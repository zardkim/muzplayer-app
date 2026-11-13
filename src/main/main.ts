import { app, BrowserWindow, dialog, globalShortcut, ipcMain, Menu, nativeImage, net, Notification, shell, Tray, type IpcMainInvokeEvent } from 'electron'
import { spawn } from 'node:child_process'
import { createWriteStream } from 'node:fs'
import { unlink } from 'node:fs/promises'
import { join } from 'node:path'
import { once } from 'node:events'
import { atLeast, appSession, firstReachable, forget, MIN_SERVER, PARTITION, probe, remember, setupCertificates, trustCertificate, type Probe } from './server'
import { DEFAULT_SHORTCUTS, normalizeServer, settings, update, type Shortcuts } from './settings'

// muzplayer for Windows: a client for a muzplayer server (the NAS). The window shows the server's
// own web app; this process adds what a browser can't: the tray (keeps playing with the window
// closed), global shortcuts, one instance, and the connection screen. docs/windows_app_plan.md in
// the muzplayer repository has the plan.

type Command = 'toggle' | 'next' | 'prev'
interface PlayerState { title: string; artist: string; playing: boolean; position: number; duration: number }

const RENDERER = join(__dirname, '..', 'renderer')
const PRELOAD = join(__dirname, '..', 'preload')
let win: BrowserWindow | null = null
let tray: Tray | null = null
let server: Probe | null = null // the server the window shows
let state: PlayerState | null = null // what the web app last told us (src/native.ts on the server)
let quitting = false

if (!app.requestSingleInstanceLock()) app.quit()
app.setAppUserModelId('kr.nurilab.muzplayer') // the taskbar and notifications group under this name

// ---- the window ----
function createWindow() {
  const b = settings().bounds
  win = new BrowserWindow({
    x: b.x,
    y: b.y,
    width: b.width,
    height: b.height,
    minWidth: 380,
    minHeight: 560,
    show: false,
    title: 'muzplayer',
    icon: join(RENDERER, 'icon.png'),
    backgroundColor: '#ffffff',
    autoHideMenuBar: true, // Alt shows it
    webPreferences: {
      partition: PARTITION,
      preload: join(PRELOAD, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      backgroundThrottling: false, // music keeps time with the window hidden in the tray
      spellcheck: false,
      additionalArguments: [`--muz-version=${app.getVersion()}`], // window.muzNative.version
    },
  })
  if (b.maximized) win.maximize()
  win.once('ready-to-show', () => win?.show())
  const save = () => {
    if (!win || win.isMinimized()) return
    update({ bounds: { ...win.getNormalBounds(), maximized: win.isMaximized() } })
  }
  win.on('resized', save)
  win.on('moved', save)
  win.on('maximize', save)
  win.on('unmaximize', save)
  win.on('close', (e) => {
    if (quitting || !settings().closeToTray) return
    e.preventDefault() // to the tray: the music plays on
    win?.hide()
    if (!settings().trayHintShown && Notification.isSupported()) {
      new Notification({ title: 'muzplayer', body: '트레이에서 계속 재생합니다. 끝내려면 트레이 아이콘 → 종료를 누르세요.' }).show()
      update({ trayHintShown: true })
    }
  })
  guardNavigation(win)
}

/** Only the server's pages open in the window; links elsewhere (YouTube, the lyrics sites...)
 *  open in the PC's browser. */
function guardNavigation(w: BrowserWindow) {
  const allowed = (url: string) => {
    if (url.startsWith('file://')) return true // the connection screen
    try {
      return !!server && new URL(url).origin === server.origin
    } catch {
      return false
    }
  }
  w.webContents.on('will-navigate', (e, url) => {
    if (!allowed(url)) {
      e.preventDefault()
      if (/^https?:/i.test(url)) void shell.openExternal(url)
    }
  })
  w.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:/i.test(url)) void shell.openExternal(url)
    return { action: 'deny' }
  })
}

function showConnect(reason?: string) {
  server = null
  state = null
  refreshTray()
  void win?.loadFile(join(RENDERER, 'connect.html'), { query: reason ? { reason } : {} })
}

function openServer(p: Probe) {
  server = p
  remember(p.origin)
  void win?.loadURL(p.origin + '/')
  refreshTray()
  buildMenu()
}

function focusWindow() {
  if (!win) return
  if (win.isMinimized()) win.restore()
  win.show()
  win.focus()
}

// ---- player commands (tray, shortcuts) → the web app ----
function send(cmd: Command) {
  if (!win || !server) return
  win.webContents.send('muz:command', cmd)
}

// ---- tray ----
function trayIcon() {
  const img = nativeImage.createFromPath(join(RENDERER, 'tray.png'))
  img.addRepresentation({ scaleFactor: 2, buffer: nativeImage.createFromPath(join(RENDERER, 'tray@2x.png')).toPNG() })
  return img
}

function refreshTray() {
  if (!tray) return
  const song = state?.title ? `${state.title}${state.artist ? ` — ${state.artist}` : ''}` : ''
  tray.setToolTip(song ? `muzplayer\n${state?.playing ? '▶' : '❚❚'} ${song}`.slice(0, 127) : 'muzplayer')
  const canPlay = !!server
  tray.setContextMenu(
    Menu.buildFromTemplate([
      { label: song || 'muzplayer', enabled: false },
      { type: 'separator' },
      { label: state?.playing ? '일시정지' : '재생', enabled: canPlay, click: () => send('toggle') },
      { label: '다음 곡', enabled: canPlay, click: () => send('next') },
      { label: '이전 곡', enabled: canPlay, click: () => send('prev') },
      { type: 'separator' },
      { label: '열기', click: focusWindow },
      { label: '서버 바꾸기…', click: () => (focusWindow(), showConnect('change')) },
      { label: '창을 닫으면 트레이로', type: 'checkbox', checked: settings().closeToTray, click: (i) => update({ closeToTray: i.checked }) },
      { type: 'separator' },
      { label: '종료', click: () => ((quitting = true), app.quit()) },
    ]),
  )
}

function createTray() {
  tray = new Tray(trayIcon())
  tray.on('click', focusWindow)
  refreshTray()
}

// ---- global shortcuts ----
/** Registers the shortcuts; returns those another app already holds. */
function registerShortcuts(s: Shortcuts): string[] {
  globalShortcut.unregisterAll()
  if (!s.enabled) return []
  const failed: string[] = []
  for (const [cmd, accel] of [['toggle', s.toggle], ['next', s.next], ['prev', s.prev]] as const) {
    if (!accel) continue
    try {
      if (!globalShortcut.register(accel, () => send(cmd))) failed.push(accel)
    } catch {
      failed.push(accel) // not a valid accelerator
    }
  }
  return failed
}

// ---- menu (Alt) ----
function buildMenu() {
  Menu.setApplicationMenu(
    Menu.buildFromTemplate([
      {
        label: '파일',
        submenu: [
          { label: '서버 바꾸기…', click: () => showConnect('change') },
          { label: '설정…', click: () => showConnect('settings') },
          { type: 'separator' },
          { label: '창 닫기', accelerator: 'CmdOrCtrl+W', click: () => win?.close() },
          { label: '종료', accelerator: 'CmdOrCtrl+Q', click: () => ((quitting = true), app.quit()) },
        ],
      },
      {
        label: '보기',
        submenu: [
          { role: 'reload', label: '새로고침' },
          { role: 'forceReload', label: '강력 새로고침' },
          { type: 'separator' },
          { role: 'resetZoom', label: '실제 크기' },
          { role: 'zoomIn', label: '확대' },
          { role: 'zoomOut', label: '축소' },
          { type: 'separator' },
          { role: 'togglefullscreen', label: '전체 화면' },
          { role: 'toggleDevTools', label: '개발자 도구' },
        ],
      },
      {
        label: '도움말',
        submenu: [
          {
            label: 'muzplayer 정보',
            click: () =>
              void dialog.showMessageBox(win!, {
                type: 'info',
                title: 'muzplayer',
                message: `muzplayer for Windows ${app.getVersion()}`,
                detail: server
                  ? `서버: ${server.origin}\n서버 버전: ${server.version ?? '?'}` +
                    (atLeast(server.version, MIN_SERVER) ? '' : `\n\n트레이·단축키로 재생을 조작하려면 서버를 ${MIN_SERVER} 이상으로 업데이트하세요.`)
                  : '서버에 연결되지 않음',
              }),
          },
        ],
      },
    ]),
  )
}

// ---- update (the server's settings page: "update now") ----
// The installer the server names (the latest release on its Gitea) is downloaded into the temp
// folder, the progress shown in the page, then run silently (/S: installs over this one, per user)
// with --updated (waits for this one to quit) and --force-run (starts the new version), and this one quits so its files can be replaced.
let updating = false
const INSTALLER = /\/releases\/download\/[^/]+\/[^/]+\.exe$/i

async function installUpdate(e: IpcMainInvokeEvent, url: string): Promise<{ ok: boolean; error?: string }> {
  if (e.sender !== win?.webContents) return { ok: false, error: 'forbidden' }
  if (process.platform !== 'win32') return { ok: false, error: 'not_windows' }
  if (updating) return { ok: false, error: 'busy' }
  let u: URL
  try {
    u = new URL(url)
  } catch {
    return { ok: false, error: 'bad_url' }
  }
  if (!['https:', 'http:'].includes(u.protocol) || !INSTALLER.test(u.pathname)) return { ok: false, error: 'bad_url' }
  updating = true
  const file = join(app.getPath('temp'), `muzplayer-update-${Date.now()}.exe`)
  try {
    const res = await net.fetch(u.href, { redirect: 'follow' })
    if (!res.ok || !res.body) throw new Error(`HTTP ${res.status}`)
    const total = Number(res.headers.get('content-length')) || 0
    const out = createWriteStream(file)
    const reader = res.body.getReader()
    let got = 0
    let told = 0
    let head: Uint8Array | null = null
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      head ??= value
      got += value.length
      if (!out.write(value)) await once(out, 'drain')
      if (total && Date.now() - told > 250) {
        told = Date.now()
        e.sender.send('muz:update-progress', got / total)
      }
    }
    await new Promise<void>((resolve, reject) => out.end((err?: Error | null) => (err ? reject(err) : resolve())))
    if ((total && got !== total) || !head || head[0] !== 0x4d || head[1] !== 0x5a) throw new Error('not a whole installer') // "MZ": a Windows program
    e.sender.send('muz:update-progress', 1)
    spawn(file, ['/S', '--updated', '--force-run'], { detached: true, stdio: 'ignore' }).unref()
    setTimeout(() => {
      quitting = true
      app.quit()
    }, 800)
    return { ok: true }
  } catch (err) {
    console.warn('update failed:', err)
    updating = false
    await unlink(file).catch(() => {})
    return { ok: false, error: 'download' }
  }
}

// ---- IPC ----
function ipc() {
  // the connection screen
  ipcMain.handle('connect:state', () => ({
    servers: settings().servers,
    current: server?.origin ?? null,
    closeToTray: settings().closeToTray,
    shortcuts: settings().shortcuts,
    defaults: DEFAULT_SHORTCUTS,
    version: app.getVersion(),
  }))
  ipcMain.handle('connect:probe', async (_e, input: string) => {
    const origin = normalizeServer(input)
    return origin ? probe(origin) : { ok: false, origin: input, error: 'unreachable' }
  })
  ipcMain.handle('connect:open', async (_e, input: string) => {
    const origin = normalizeServer(input)
    if (!origin) return { ok: false, origin: input, error: 'unreachable' }
    const result = await probe(origin)
    if (result.ok) openServer(result)
    return result
  })
  ipcMain.handle('connect:trust', (_e, host: string, fingerprint: string) => trustCertificate(host, fingerprint))
  ipcMain.handle('connect:forget', (_e, origin: string) => forget(origin))
  ipcMain.handle('connect:settings', (_e, change: { closeToTray?: boolean; shortcuts?: Shortcuts }) => {
    update(change)
    refreshTray()
    return { failed: change.shortcuts ? registerShortcuts(settings().shortcuts) : [] }
  })
  ipcMain.handle('muz:update', installUpdate)
  // the web app (src/native.ts on the server) tells what plays
  ipcMain.on('muz:state', (e, s: PlayerState) => {
    if (e.sender !== win?.webContents) return
    state = s
    refreshTray()
    if (win) win.setProgressBar(s.duration > 0 && s.playing ? Math.min(1, s.position / s.duration) : -1)
  })
}

// ---- start ----
app.on('second-instance', focusWindow)
app.on('before-quit', () => (quitting = true))
app.on('will-quit', () => globalShortcut.unregisterAll())
app.on('window-all-closed', () => {
  if (quitting || !settings().closeToTray) app.quit()
})

app.whenReady().then(async () => {
  setupCertificates()
  // the server's pages may ask for these (notifications for the remote control, sound output)
  appSession().setPermissionRequestHandler((wc, permission, callback) => {
    const fromServer = !!server && wc.getURL().startsWith(server.origin)
    callback(fromServer && ['media', 'notifications', 'clipboard-sanitized-write', 'speaker-selection', 'fullscreen'].includes(permission))
  })
  ipc()
  buildMenu()
  createWindow()
  createTray()
  const failed = registerShortcuts(settings().shortcuts)
  if (failed.length) console.warn('shortcuts taken by another app:', failed.join(', '))
  const found = await firstReachable()
  if (found) {
    openServer(found)
    if (!atLeast(found.version, MIN_SERVER)) console.warn(`server ${found.version}: tray and shortcuts need ${MIN_SERVER}`)
  } else showConnect(settings().servers.length ? 'unreachable' : undefined)
})
