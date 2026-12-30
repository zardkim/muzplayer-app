import { app, BrowserWindow, clipboard, dialog, globalShortcut, ipcMain, Menu, nativeImage, net, Notification, powerSaveBlocker, screen, shell, Tray, type IpcMainInvokeEvent, type MenuItemConstructorOptions } from 'electron'
import { spawn } from 'node:child_process'
import { accessSync, constants, createWriteStream } from 'node:fs'
import { unlink, writeFile } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { once } from 'node:events'
import { atLeast, appSession, firstReachable, forget, MIN_SERVER, PARTITION, probe, remember, setupCertificates, trustCertificate, type Probe } from './server'
import { DEFAULT_SHORTCUTS, normalizeServer, settings, update, type LyricsStyle, type Shortcuts } from './settings'

// muzplayer for Windows and macOS: a client for a muzplayer server (the NAS). The window shows the
// server's own web app; this process adds what a browser can't: the tray / menu bar icon (keeps
// playing with the window closed), global shortcuts, a mini player, opening at login, one instance,
// and the connection screen. docs/windows_app_plan.md in the muzplayer repository has the plan.

type Command = 'toggle' | 'next' | 'prev' | 'video'
interface PlayerState { title: string; artist: string; playing: boolean; position: number; duration: number; cover?: string; video?: boolean; seekable?: boolean }

const isMac = process.platform === 'darwin'
const TRAY = isMac ? '메뉴 막대' : '트레이'

const RENDERER = join(__dirname, '..', 'renderer')
const PRELOAD = join(__dirname, '..', 'preload')
let win: BrowserWindow | null = null
let mini: BrowserWindow | null = null
let tray: Tray | null = null
let server: Probe | null = null // the server the window shows
let state: PlayerState | null = null // what the web app last told us (src/native.ts on the server)
type Lyric = { prev: string; now: string; next: string; synced: boolean } | null
let lyric: Lyric = null // the line being sung and the next (server 0.85.1 and later)
let colors: Record<string, string> | null = null // the page's theme, for the mini player
let quitting = false
// opened at login: only the tray / menu bar icon, no window
const openedHidden = process.argv.includes('--hidden') || (isMac && app.getLoginItemSettings().wasOpenedAtLogin)

// The player keeps its own time with its window hidden, minimized or behind others: Chromium
// otherwise slows a page it can't see (a Mac's covered or hidden window above all), and then the
// mini player and the lyrics fall behind the song.
app.commandLine.appendSwitch('disable-renderer-backgrounding')
app.commandLine.appendSwitch('disable-background-timer-throttling')
app.commandLine.appendSwitch('disable-backgrounding-occluded-windows')
// a Mac: App Nap would slow the whole app while music plays in the background (on while playing)
let napBlocker = -1
function keepAwake(playing: boolean) {
  if (!isMac) return
  if (playing && napBlocker < 0) napBlocker = powerSaveBlocker.start('prevent-app-suspension')
  else if (!playing && napBlocker >= 0) {
    powerSaveBlocker.stop(napBlocker)
    napBlocker = -1
  }
}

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
      autoplayPolicy: 'no-user-gesture-required', // remote playback, shortcuts and the mini player may start music
      spellcheck: false,
      additionalArguments: [`--muz-version=${app.getVersion()}`], // window.muzNative.version
    },
  })
  if (b.maximized) win.maximize()
  win.once('ready-to-show', () => !openedHidden && win?.show())
  const save = () => {
    if (!win || win.isMinimized()) return
    update({ bounds: { ...win.getNormalBounds(), maximized: win.isMaximized() } })
  }
  win.on('resized', save)
  win.on('moved', save)
  win.on('maximize', save)
  win.on('unmaximize', save)
  win.on('close', (e) => {
    if (quitting || (!isMac && !settings().closeToTray)) return // a Mac: the window always hides, as Mac apps' do
    e.preventDefault() // to the tray: the music plays on
    win?.hide()
    if (!settings().trayHintShown && Notification.isSupported()) {
      new Notification({ title: 'muzplayer', body: `${TRAY}에서 계속 재생합니다. 끝내려면 ${TRAY} 아이콘 → 종료를 누르세요.` }).show()
      update({ trayHintShown: true })
    }
  })
  // Windows: minimized, the player hides and the mini player stays (its own taskbar button, its
  // preview with ⏮ ⏯ ⏭) instead of a picture of the page; its cover, or the tray, brings the player back
  win.on('minimize', () => {
    if (process.platform !== 'win32' || !settings().minimizeToMini || !server) return
    win?.hide()
    openMini()
  })
  for (const ev of ['show', 'hide', 'minimize', 'restore'] as const) win.on(ev as 'show', tellWindows)
  guardNavigation(win)
  editing(win)
}

/** The page: which windows can be seen. It draws its bars moving with the music, and sends the mini
 *  player's, only for those. */
function tellWindows() {
  const seen = (w: BrowserWindow | null) => !!w && !w.isDestroyed() && w.isVisible() && !w.isMinimized()
  win?.webContents.send('muz:windows', { main: seen(win), mini: seen(mini) })
}

/** Copy and paste in the page: a right-click menu (Electron has none of its own), and on a Mac
 *  ⌃C ⌃V ⌃X ⌃A ⌃Z as well as ⌘ — a Windows keyboard's Ctrl, in a Mac on a PC (a virtual machine). */
function editing(w: BrowserWindow) {
  const wc = w.webContents
  wc.on('context-menu', (_e, p) => {
    const f = p.editFlags
    const items: MenuItemConstructorOptions[] = []
    if (p.isEditable) {
      items.push({ role: 'undo', label: '실행 취소', enabled: f.canUndo }, { role: 'redo', label: '다시 실행', enabled: f.canRedo }, { type: 'separator' })
      items.push({ role: 'cut', label: '잘라내기', enabled: f.canCut }, { role: 'copy', label: '복사', enabled: f.canCopy }, { role: 'paste', label: '붙여넣기', enabled: f.canPaste })
      items.push({ type: 'separator' }, { role: 'selectAll', label: '모두 선택', enabled: f.canSelectAll })
    } else if (p.selectionText.trim()) {
      items.push({ role: 'copy', label: '복사' })
    }
    if (/^https?:/i.test(p.linkURL)) {
      if (items.length) items.push({ type: 'separator' })
      items.push({ label: '링크 주소 복사', click: () => clipboard.writeText(p.linkURL) })
    }
    if (items.length) Menu.buildFromTemplate(items).popup({ window: w })
  })
  if (!isMac) return
  const edits: Record<string, () => void> = { c: () => wc.copy(), v: () => wc.paste(), x: () => wc.cut(), a: () => wc.selectAll(), z: () => wc.undo() }
  wc.on('before-input-event', (e, i) => {
    const run = i.type === 'keyDown' && i.control && !i.meta && !i.alt && !i.shift && edits[i.key.toLowerCase()]
    if (!run) return
    e.preventDefault()
    run()
  })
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

function openServer(p: Probe, loading = false) {
  server = p
  remember(p.origin)
  if (!loading) void win?.loadURL(p.origin + '/')
  refreshTray()
  buildMenu()
}

function focusWindow() {
  if (!win) return
  if (win.isMinimized()) win.restore()
  win.show()
  win.focus()
}

// ---- player commands (tray, shortcuts, mini player) → the web app ----
function send(cmd: Command) {
  if (!win || !server) return
  win.webContents.send('muz:command', cmd)
}

// ---- tray (a Mac: the menu bar) ----
function trayIcon() {
  // a Mac: a black-and-white template image, drawn light or dark to match the menu bar
  const name = isMac ? 'trayTemplate' : 'tray'
  const img = nativeImage.createFromPath(join(RENDERER, `${name}.png`))
  img.addRepresentation({ scaleFactor: 2, buffer: nativeImage.createFromPath(join(RENDERER, `${name}@2x.png`)).toPNG() })
  if (isMac) img.setTemplateImage(true)
  return img
}

/** A Mac: an SF Symbol before a menu item (play.fill, forward.fill…); Windows: none. */
const symbol = (name: string): { icon?: Electron.NativeImage } => {
  if (!isMac) return {}
  try {
    const icon = nativeImage.createMenuSymbol(name)
    return icon.isEmpty() ? {} : { icon }
  } catch {
    return {} // an older macOS without this symbol
  }
}

const cut = (text: string, max: number) => (text.length > max ? `${text.slice(0, max - 1)}…` : text)

function refreshTray() {
  if (!tray) return
  const song = state?.title ? `${state.title}${state.artist ? ` — ${state.artist}` : ''}` : ''
  tray.setToolTip(song ? `muzplayer\n${state?.playing ? '▶' : '❚❚'} ${song}`.slice(0, 127) : 'muzplayer')
  // a Mac: the song beside the icon while it plays
  if (isMac) tray.setTitle(song && state?.playing ? ` ${cut(song, 30)}` : '')
  const canPlay = !!server
  tray.setContextMenu(
    Menu.buildFromTemplate([
      { label: song || 'muzplayer', enabled: false, ...symbol('music.note') },
      { type: 'separator' },
      { label: state?.playing ? '일시정지' : '재생', enabled: canPlay, click: () => send('toggle'), ...symbol(state?.playing ? 'pause.fill' : 'play.fill') },
      { label: '다음 곡', enabled: canPlay, click: () => send('next'), ...symbol('forward.fill') },
      { label: '이전 곡', enabled: canPlay, click: () => send('prev'), ...symbol('backward.fill') },
      { type: 'separator' },
      { label: '열기', click: focusWindow, ...symbol('macwindow') },
      { label: '미니 플레이어', type: 'checkbox', checked: !!mini, enabled: canPlay, click: toggleMini, ...symbol('pip') },
      { label: '가사 창', submenu: lyricsMenuItems(), ...symbol('quote.bubble') },
      { label: '서버 바꾸기…', click: () => (focusWindow(), showConnect('change')), ...symbol('server.rack') },
      ...(isMac ? [] : ([{ label: '창을 닫으면 트레이로', type: 'checkbox', checked: settings().closeToTray, click: (i) => update({ closeToTray: i.checked }) }] as MenuItemConstructorOptions[])),
      ...(process.platform === 'win32'
        ? ([{ label: '최소화하면 미니 플레이어로', type: 'checkbox', checked: settings().minimizeToMini, click: (i) => update({ minimizeToMini: i.checked }) }] as MenuItemConstructorOptions[])
        : []),
      { label: '로그인할 때 열기', type: 'checkbox', checked: app.getLoginItemSettings().openAtLogin, click: (i) => setLoginItem(i.checked), ...symbol('person.crop.circle') },
      { type: 'separator' },
      { label: '종료', click: () => ((quitting = true), app.quit()), ...symbol('power') },
    ]),
  )
}

function createTray() {
  tray = new Tray(trayIcon())
  if (!isMac) tray.on('click', focusWindow) // a Mac: a click opens the menu
  refreshTray()
}

// opened at login: in the tray / menu bar only (openedHidden)
function setLoginItem(on: boolean) {
  app.setLoginItemSettings({ openAtLogin: on, args: isMac ? [] : ['--hidden'] })
  refreshTray()
}

// ---- mini player: a small window above the others (cover, title, ⏮ ⏯ ⏭) ----
/** A saved position, if it is still on a screen (not on a monitor since unplugged). */
function onScreen<T extends { x: number; y: number }>(p: T | null): T | null {
  if (!p) return null
  return screen.getAllDisplays().some(({ workArea: a }) => p.x >= a.x - 40 && p.y >= a.y - 20 && p.x < a.x + a.width - 80 && p.y < a.y + a.height - 40) ? p : null
}

// the bar (cover, title, buttons), and the lyrics' two lines under it when shown
// The mini player (mini.html: cover, title, ⏮ ⏯ ⏭) and, apart from it, the lyrics window
// (lyrics.html: 2 or 3 lines, wrapped, its height fitted to them). Minimizing the mini player
// leaves the lyrics window as it is; with lyricsStyle.floatMinimized it floats then instead: no
// background, just the lines, above everything.
// Windows: the mini player has its own taskbar button (with ⏮ ⏯ ⏭ in its preview); minimizing
// the player window hides it and leaves the mini player there (settings.minimizeToMini).
const MINI_HEIGHT = 92
const MINI_MIN = { width: 300, height: 92 }
const MINI_MAX = { width: 640, height: 200 }
// the lyrics window's width, dragged at its sides or with ↔: between these (along the bottom: wider)
const LYRICS_MIN = 260
const lyricsMax = () => (style().bottom ? 1800 : 900)
let lyricsWin: BrowserWindow | null = null
// Where the lyrics window was put and how wide: the one source for it. Whatever fits its height, locks
// it or shows it again sets the window from here, never from where the system says it is (on Windows
// at 125% or 150% that reads back rounded, and each time a little off). y: its top; along the bottom
// of the screen its bottom edge, as it grows upwards there. Only a drag changes it.
type Place = { x: number; y: number; width: number }
let lyricsPlace: Place | null = null
let lyricsHeight = 90
let lyricsSetting = false // the window is being set from lyricsPlace: its move events are not a drag
let lyricsSet: Electron.Rectangle | null = null // what it read back as then
const lyricsMode = () => (style().floatMinimized && mini?.isMinimized() ? 'float' : 'panel')

/** The lyrics button: 1 line → 2 lines → 3 lines → off → 1 line. */
function cycleMiniLyrics() {
  const lines = ({ 1: 2, 2: 3, 3: 0, 0: 1 } as const)[settings().miniLyricsLines] ?? 2
  update({ miniLyricsLines: lines })
  mini?.webContents.send('mini:lyricsShown', lines)
  if (!lines) return lyricsWin?.close()
  if (lyricsWin) lyricsWin.webContents.send('lyrics:lines', lines)
  else openLyrics()
}

function openLyrics() {
  if (lyricsWin || !mini || !settings().miniLyricsLines) return
  const saved = settings().lyricsBounds
  const m = mini.getBounds()
  const at = onScreen(saved) ? saved! : { x: m.x, y: m.y + m.height + 8, width: 400 }
  lyricsPlace = { x: at.x, y: at.y, width: Math.min(900, Math.max(LYRICS_MIN, at.width || 400)) }
  lyricsHeight = 90
  lyricsSet = null
  lyricsWin = new BrowserWindow({
    x: at.x,
    y: at.y,
    width: lyricsPlace.width,
    height: lyricsHeight,
    frame: false,
    transparent: true, // the floating look; the panel paints its own background
    backgroundColor: '#00000000',
    hasShadow: false,
    resizable: false, // its width: the ↔ buttons (a transparent window can't be resized by its edges everywhere)
    alwaysOnTop: true,
    skipTaskbar: true,
    fullscreenable: false,
    minimizable: false,
    maximizable: false,
    title: 'muzplayer',
    webPreferences: { preload: join(PRELOAD, 'preload.js'), contextIsolation: true, nodeIntegration: false, sandbox: true },
  })
  lyricsWin.setAlwaysOnTop(true, 'floating')
  if (isMac) lyricsWin.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true })
  void lyricsWin.loadFile(join(RENDERER, 'lyrics.html'))
  lyricsWin.webContents.on('did-finish-load', () => {
    lyricsWin?.webContents.send('lyrics:theme', colors)
    lyricsWin?.webContents.send('lyrics:lines', settings().miniLyricsLines)
    lyricsWin?.webContents.send('lyrics:mode', lyricsMode())
    lyricsWin?.webContents.send('lyrics:lyric', lyric)
    applyStyle()
    if (style().bottom) placeLyrics(true)
  })
  lyricsWin.on('move', lyricsMoved) // while dragged
  lyricsWin.on('moved', () => (lyricsMoved(), saveLyricsPlace())) // let go: remembered for next time too
  lyricsWin.on('close', saveLyricsPlace)
  lyricsWin.on('closed', () => (lyricsWin = null))
}

/** Puts the window at lyricsPlace, as high as its lines. */
function setLyricsBounds() {
  if (!lyricsWin || !lyricsPlace) return
  const { x, y, width } = lyricsPlace
  lyricsSetting = true
  lyricsWin.setBounds({ x, y: style().bottom ? y - lyricsHeight : y, width, height: lyricsHeight })
  lyricsSetting = false
  lyricsSet = lyricsWin.getBounds()
}

/** The window moved: dragged, unless it is only where setLyricsBounds put it. */
function lyricsMoved() {
  if (!lyricsWin || !lyricsPlace || lyricsSetting) return
  const b = lyricsWin.getBounds()
  if (lyricsSet && b.x === lyricsSet.x && b.y === lyricsSet.y) return
  // locked it can't be dragged: moved by the system (a screen asleep), its place stays what it was
  if (style().locked && onScreen(lyricsPlace)) return
  lyricsSet = null
  lyricsPlace = { ...lyricsPlace, x: b.x, y: style().bottom ? b.y + b.height : b.y }
}

function saveLyricsPlace() {
  if (lyricsPlace) update(style().bottom ? { lyricsBottom: lyricsPlace } : { lyricsBounds: lyricsPlace })
}

/** Its width, between the limits; along the bottom it stays centred on where it was. */
function resizeLyrics(by: number) {
  if (!lyricsWin || !lyricsPlace) return
  const width = Math.min(lyricsMax(), Math.max(LYRICS_MIN, lyricsPlace.width + by))
  const x = style().bottom ? lyricsPlace.x - Math.round((width - lyricsPlace.width) / 2) : lyricsPlace.x
  lyricsPlace = { ...lyricsPlace, x, width }
  setLyricsBounds()
  saveLyricsPlace()
  lyricsWin.webContents.send('lyrics:resized')
}

function closeLyrics() {
  update({ miniLyricsLines: 0 })
  mini?.webContents.send('mini:lyricsShown', 0)
  lyricsWin?.close()
}

function setLyricsMode() {
  lyricsWin?.webContents.send('lyrics:mode', lyricsMode())
}

// ---- the lyrics window's look and behaviour (its right-click menu, the tray's 가사 창) ----
const style = () => settings().lyricsStyle
const SIZES = ['80%', '100%', '120%', '140%', '170%']
const COLORS: [string, string][] = [['theme', '테마색'], ['#ffd43b', '노랑'], ['#4dabf7', '하늘'], ['#f783ac', '분홍'], ['#69db7c', '초록'], ['#ffffff', '흰색']]
// gradients (lyrics.html GRADIENTS): across the line being sung
const GRADIENTS: [string, string][] = [['grad:theme', '테마색 그라데이션'], ['grad:sunset', '노을 (주황 → 분홍)'], ['grad:ocean', '바다 (하늘 → 보라)'], ['grad:aurora', '오로라 (초록 → 파랑)'], ['grad:rainbow', '무지개']]
// beside the mini player: how much of the lyrics' background shows; 0 = the lines only, as when floating
const PANEL_ALPHAS: [number, string][] = [[1, '불투명'], [0.5, '반투명 (50%)'], [0.2, '80% 투명'], [0.05, '95% 투명'], [0, '없음 (글자만)']]

function setStyle(change: Partial<LyricsStyle>) {
  const was = style()
  lyricsMoved() // locked where it is now
  saveLyricsPlace() // along the bottom: where it was before stays kept, to go back to
  update({ lyricsStyle: { ...was, ...change } })
  if (change.bottom !== undefined && change.bottom !== was.bottom) placeLyrics()
  applyStyle()
  refreshTray()
}

function applyStyle() {
  if (!lyricsWin) return
  const s = style()
  lyricsWin.setOpacity(s.opacity)
  lyricsWin.setIgnoreMouseEvents(s.locked, { forward: true }) // locked: clicks go to what is under it
  lyricsWin.webContents.send('lyrics:style', s)
  setLyricsMode()
  lyricsVisibility()
}

/** Along the bottom of its screen (wide, centred; `kept`: or where it was dragged to since), or back where it was. */
function placeLyrics(kept = false) {
  if (!lyricsWin || !lyricsPlace) return
  if (style().bottom) {
    const saved = settings().lyricsBottom
    if (kept && saved && onScreen({ x: saved.x, y: saved.y - lyricsHeight })) lyricsPlace = saved
    else {
      const a = screen.getDisplayMatching(lyricsWin.getBounds()).workArea
      const width = Math.min(1400, Math.round(a.width * 0.7))
      lyricsPlace = { x: a.x + Math.round((a.width - width) / 2), y: a.y + a.height - 24, width }
    }
  } else {
    const b = onScreen(settings().lyricsBounds)
    if (b) lyricsPlace = { x: b.x, y: b.y, width: Math.min(900, Math.max(LYRICS_MIN, b.width)) }
    else lyricsPlace = { ...lyricsPlace, y: lyricsPlace.y - lyricsHeight, width: Math.min(900, lyricsPlace.width) }
  }
  setLyricsBounds()
  lyricsWin.webContents.send('lyrics:resized')
}

/** Hidden while there are no synced lyrics, or while paused, when asked. */
function lyricsVisibility() {
  if (!lyricsWin) return
  const s = style()
  const hide = (s.hideNoLyrics && !lyric?.synced) || (s.hidePaused && !state?.playing)
  if (hide && lyricsWin.isVisible()) lyricsWin.hide()
  else if (!hide && !lyricsWin.isVisible()) {
    lyricsWin.showInactive()
    setLyricsBounds() // shown again where it was (a hidden window may come back elsewhere)
  }
}

function lyricsMenuItems(): MenuItemConstructorOptions[] {
  const s = style()
  return [
    { label: '잠금 (클릭이 뒤로 통과)', type: 'checkbox', checked: s.locked, click: (i) => setStyle({ locked: i.checked }) },
    { label: '화면 아래 가로로', type: 'checkbox', checked: s.bottom, click: (i) => setStyle({ bottom: i.checked }) },
    { type: 'separator' },
    { label: '글자 크기', submenu: SIZES.map((label, n) => ({ label, type: 'radio' as const, checked: s.size === n, click: () => setStyle({ size: n }) })) },
    { label: '투명도', submenu: ([[1, '불투명'], [0.8, '80%'], [0.6, '60%'], [0.4, '40%']] as const).map(([v, label]) => ({ label, type: 'radio' as const, checked: s.opacity === v, click: () => setStyle({ opacity: v }) })) },
    { label: '배경 투명도', submenu: PANEL_ALPHAS.map(([v, label]) => ({ label, type: 'radio' as const, checked: s.panelAlpha === v, click: () => setStyle({ panelAlpha: v }) })) },
    { label: '미니 플레이어를 최소화하면 글자만', type: 'checkbox', checked: s.floatMinimized, click: (i) => setStyle({ floatMinimized: i.checked }) },
    { label: '글자만 떠 있을 때 배경', enabled: s.floatMinimized, submenu: ([[0, '없음'], [1, '옅게'], [2, '진하게']] as const).map(([v, label]) => ({ label, type: 'radio' as const, checked: s.backdrop === v, click: () => setStyle({ backdrop: v }) })) },
    {
      label: '강조색',
      submenu: [
        ...COLORS.map(([v, label]) => ({ label, type: 'radio' as const, checked: s.color === v, click: () => setStyle({ color: v }) })),
        { type: 'separator' as const },
        ...GRADIENTS.map(([v, label]) => ({ label, type: 'radio' as const, checked: s.color === v, click: () => setStyle({ color: v }) })),
      ],
    },
    { type: 'separator' },
    { label: '가사 없으면 숨기기', type: 'checkbox', checked: s.hideNoLyrics, click: (i) => setStyle({ hideNoLyrics: i.checked }) },
    { label: '일시정지 중 숨기기', type: 'checkbox', checked: s.hidePaused, click: (i) => setStyle({ hidePaused: i.checked }) },
  ]
}

/** Windows: the mini player's taskbar preview has ⏮ ⏯ ⏭. */
function thumbIcon(name: string) {
  const img = nativeImage.createFromPath(join(RENDERER, `thumb-${name}.png`))
  img.addRepresentation({ scaleFactor: 2, buffer: nativeImage.createFromPath(join(RENDERER, `thumb-${name}@2x.png`)).toPNG() })
  return img
}
function setThumbar() {
  if (process.platform !== 'win32' || !mini) return
  mini.setThumbarButtons([
    { tooltip: '이전 곡', icon: thumbIcon('prev'), click: () => send('prev') },
    { tooltip: state?.playing ? '일시정지' : '재생', icon: thumbIcon(state?.playing ? 'pause' : 'play'), click: () => send('toggle') },
    { tooltip: '다음 곡', icon: thumbIcon('next'), click: () => send('next') },
  ])
}

function toggleMini() {
  if (mini) return mini.close()
  openMini()
}

function openMini() {
  if (mini) {
    if (mini.isMinimized()) mini.restore()
    return mini.show()
  }
  if (!server) return
  const at = onScreen(settings().miniBounds)
  mini = new BrowserWindow({
    ...(at ?? {}),
    width: Math.min(MINI_MAX.width, Math.max(MINI_MIN.width, at?.width ?? 360)),
    height: Math.min(MINI_MAX.height, Math.max(MINI_MIN.height, at?.height ?? MINI_HEIGHT)),
    // its size: dragged at its edges, between these (mini.html grows the cover and text with it)
    minWidth: MINI_MIN.width,
    minHeight: MINI_MIN.height,
    maxWidth: MINI_MAX.width,
    maxHeight: MINI_MAX.height,
    frame: false,
    resizable: true,
    alwaysOnTop: true,
    skipTaskbar: isMac, // Windows: its own taskbar button, grouped with the app's
    fullscreenable: false,
    minimizable: true, // minimized: the lyrics window stays
    maximizable: false,
    title: 'muzplayer',
    icon: join(RENDERER, 'icon.png'),
    backgroundColor: colors?.bg || '#1b1b1b',
    webPreferences: { preload: join(PRELOAD, 'preload.js'), contextIsolation: true, nodeIntegration: false, sandbox: true },
  })
  if (isMac) mini.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true })
  void mini.loadFile(join(RENDERER, 'mini.html'))
  mini.webContents.on('did-finish-load', () => {
    mini?.webContents.send('mini:theme', colors)
    mini?.webContents.send('mini:lyricsShown', settings().miniLyricsLines)
    mini?.webContents.send('mini:coverLook', settings().coverLook)
    mini?.webContents.send('mini:state', state)
    setThumbar()
    tellWindows()
  })
  mini.on('minimize', setLyricsMode)
  mini.on('restore', setLyricsMode)
  mini.on('show', setLyricsMode)
  for (const ev of ['show', 'hide', 'minimize', 'restore'] as const) mini.on(ev as 'show', tellWindows)
  mini.on('close', () => {
    const b = mini!.getBounds()
    update({ miniBounds: { x: b.x, y: b.y, width: b.width, height: b.height }, mini: quitting }) // open again next time only if open at quit
    lyricsWin?.close()
  })
  mini.on('closed', () => {
    mini = null
    if (!quitting) tellWindows()
    refreshTray()
  })
  mini.once('ready-to-show', openLyrics)
  setTimeout(openLyrics, 500) // ready-to-show may have passed for a small page
  refreshTray()
}

// ---- global shortcuts ----
/** Registers the shortcuts; returns those another app already holds. */
function registerShortcuts(s: Shortcuts): string[] {
  globalShortcut.unregisterAll()
  if (!s.enabled) return []
  const failed: string[] = []
  for (const [cmd, accel] of [['toggle', s.toggle], ['next', s.next], ['prev', s.prev], ['mini', s.mini]] as const) {
    if (!accel) continue
    try {
      if (!globalShortcut.register(accel, () => (cmd === 'mini' ? toggleMini() : send(cmd)))) failed.push(accel)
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
      // a Mac: the app's own menu (About, Hide, Quit ⌘Q) and Edit, without which ⌘C ⌘V ⌘A do nothing in the page.
      // Each item named here: Electron's appMenu/editMenu name theirs in English ("About muzplayer")
      ...(isMac
        ? ([
            {
              label: app.name,
              submenu: [
                { role: 'about', label: `${app.name}에 관하여` },
                { type: 'separator' },
                { label: '설정…', accelerator: 'Cmd+,', click: () => showConnect('settings') },
                { type: 'separator' },
                { role: 'services', label: '서비스' },
                { type: 'separator' },
                { role: 'hide', label: `${app.name} 가리기` },
                { role: 'hideOthers', label: '기타 가리기' },
                { role: 'unhide', label: '모두 보기' },
                { type: 'separator' },
                { role: 'quit', label: `${app.name} 종료` },
              ],
            },
            {
              label: '편집',
              submenu: [
                { role: 'undo', label: '실행 취소' },
                { role: 'redo', label: '실행 복귀' },
                { type: 'separator' },
                { role: 'cut', label: '오려두기' },
                { role: 'copy', label: '복사하기' },
                { role: 'paste', label: '붙여넣기' },
                { role: 'pasteAndMatchStyle', label: '붙여넣기 및 스타일 일치시키기' },
                { role: 'delete', label: '삭제' },
                { role: 'selectAll', label: '모두 선택' },
              ],
            },
            {
              label: '윈도우',
              submenu: [
                { role: 'minimize', label: '최소화' },
                { role: 'zoom', label: '확대/축소' },
                { type: 'separator' },
                { role: 'front', label: '모두 앞으로 가져오기' },
              ],
            },
          ] as MenuItemConstructorOptions[])
        : []),
      {
        label: '파일',
        submenu: [
          { label: '서버 바꾸기…', click: () => showConnect('change') },
          { label: '설정…', click: () => showConnect('settings') },
          { label: '미니 플레이어', accelerator: settings().shortcuts.enabled ? settings().shortcuts.mini || undefined : undefined, registerAccelerator: false, click: toggleMini },
          { type: 'separator' },
          { label: '창 닫기', accelerator: 'CmdOrCtrl+W', click: () => win?.close() },
          ...(isMac ? [] : ([{ label: '종료', accelerator: 'CmdOrCtrl+Q', click: () => ((quitting = true), app.quit()) }] as MenuItemConstructorOptions[])),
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
                message: `muzplayer for ${isMac ? 'Mac' : 'Windows'} ${app.getVersion()}`,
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
// A Mac (0.5.0): the zip for this Mac's chip; a small script waits for this one to quit, unpacks it
// (ditto keeps the framework's links), clears the downloaded mark, signs it for this Mac (ad hoc:
// an M-chip Mac runs nothing unsigned), puts it in place of this muzplayer.app and opens it.
let updating = false
const INSTALLER = isMac
  ? new RegExp(`/releases/download/[^/]+/[^/]+-mac-${process.arch}\\.zip$`, 'i')
  : /\/releases\/download\/[^/]+\/[^/]+\.exe$/i

/** This muzplayer.app (…/muzplayer.app/Contents/MacOS/muzplayer), if it can be replaced. */
function macBundle(): string | null {
  const bundle = resolve(app.getPath('exe'), '..', '..', '..')
  if (!bundle.endsWith('.app') || bundle.includes('/AppTranslocation/')) return null // run from a quarantined zip: not ours to replace
  try {
    accessSync(dirname(bundle), constants.W_OK)
    return bundle
  } catch {
    return null
  }
}

const MAC_SWAP = `#!/bin/bash
# muzplayer's update: $1 the app's pid, $2 the downloaded zip, $3 the muzplayer.app to replace
exec >>"$HOME/Library/Logs/muzplayer-update.log" 2>&1
echo "$(date) update $3"
while kill -0 "$1" 2>/dev/null; do sleep 0.3; done
tmp=$(mktemp -d) || exit 1
new="$tmp/muzplayer.app"
if ditto -x -k "$2" "$tmp" && [ -d "$new" ]; then
  xattr -cr "$new"
  codesign --force --deep -s - "$new" || echo "codesign failed"
  rm -rf "$3.old"
  if mv "$3" "$3.old" && mv "$new" "$3"; then rm -rf "$3.old"; echo "done"
  else echo "swap failed"; [ -d "$3" ] || mv "$3.old" "$3"; fi
else echo "unzip failed"; fi
rm -rf "$tmp" "$2" "$0"
open "$3"
`

async function installUpdate(e: IpcMainInvokeEvent, url: string): Promise<{ ok: boolean; error?: string }> {
  if (e.sender !== win?.webContents) return { ok: false, error: 'forbidden' }
  if (process.platform !== 'win32' && !isMac) return { ok: false, error: 'not_supported' }
  if (updating) return { ok: false, error: 'busy' }
  let u: URL
  try {
    u = new URL(url)
  } catch {
    return { ok: false, error: 'bad_url' }
  }
  if (!['https:', 'http:'].includes(u.protocol) || !INSTALLER.test(u.pathname)) return { ok: false, error: 'bad_url' }
  const bundle = isMac ? macBundle() : null
  if (isMac && !bundle) return { ok: false, error: 'not_writable' }
  updating = true
  const file = join(app.getPath('temp'), `muzplayer-update-${Date.now()}.${isMac ? 'zip' : 'exe'}`)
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
    // "MZ": a Windows program; "PK": a zip
    const magic = isMac ? [0x50, 0x4b] : [0x4d, 0x5a]
    if ((total && got !== total) || !head || head[0] !== magic[0] || head[1] !== magic[1]) throw new Error('not a whole installer')
    e.sender.send('muz:update-progress', 1)
    if (isMac) {
      const script = join(app.getPath('temp'), `muzplayer-update-${Date.now()}.sh`)
      await writeFile(script, MAC_SWAP, { mode: 0o700 })
      spawn('/bin/bash', [script, String(process.pid), file, bundle!], { detached: true, stdio: 'ignore' }).unref()
    } else spawn(file, ['/S', '--updated', '--force-run'], { detached: true, stdio: 'ignore' }).unref()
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
    platform: isMac ? 'mac' : 'windows',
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
    buildMenu() // the mini player's shortcut beside it
    return { failed: change.shortcuts ? registerShortcuts(settings().shortcuts) : [] }
  })
  ipcMain.handle('muz:update', installUpdate)
  // the web app (src/native.ts on the server) tells what plays
  ipcMain.on('muz:state', (e, s: PlayerState) => {
    if (e.sender !== win?.webContents) return
    // the cover comes only when it changes (the web app's native.ts, server 0.84 and later)
    const wasPlaying = state?.playing
    state = { ...s, cover: typeof s.cover === 'string' && s.cover.startsWith('data:image/') ? s.cover : state?.cover }
    refreshTray()
    mini?.webContents.send('mini:state', state)
    keepAwake(!!state.playing)
    if (wasPlaying !== state.playing) {
      setThumbar()
      lyricsVisibility()
    }
    if (win) win.setProgressBar(s.duration > 0 && s.playing ? Math.min(1, s.position / s.duration) : -1)
  })
  // the mini player's buttons
  ipcMain.on('mini:command', (e, cmd: string) => {
    if (e.sender !== mini?.webContents) return
    if (cmd === 'toggle' || cmd === 'next' || cmd === 'prev') send(cmd)
    else if (cmd === 'video' && state?.video) {
      // the song's music videos: the list opens in the player's window
      send('video')
      focusWindow()
    }
    else if (cmd === 'open') focusWindow()
    else if (cmd === 'close') mini?.close()
    else if (cmd === 'lyrics') cycleMiniLyrics()
    else if (cmd === 'minimize') mini?.minimize()
  })
  // the cover's look: the same in the mini player and on the player page, whichever was pressed
  const COVER_LOOKS = ['cover', 'cd', 'vinyl', 'cassette']
  const setCoverLook = (look: unknown, from: Electron.WebContents) => {
    if (typeof look !== 'string' || !COVER_LOOKS.includes(look)) return
    if (look !== settings().coverLook) update({ coverLook: look })
    if (from !== mini?.webContents) mini?.webContents.send('mini:coverLook', look)
    if (from !== win?.webContents) win?.webContents.send('muz:coverLook', look)
  }
  ipcMain.on('mini:coverLook', (e, look: unknown) => {
    if (e.sender === mini?.webContents) setCoverLook(look, e.sender)
  })
  ipcMain.on('muz:coverLook', (e, look: unknown) => {
    if (e.sender === win?.webContents) setCoverLook(look, e.sender)
  })
  ipcMain.on('mini:seek', (e, seconds: number) => {
    if (e.sender !== mini?.webContents || !server || !state?.seekable || !Number.isFinite(seconds)) return
    win?.webContents.send('muz:seek', Math.min(state.duration, Math.max(0, seconds)))
  })
  // the lyrics window: its height fitted to its lines, its width (↔), back to the mini player, off
  ipcMain.on('lyrics:height', (e, h: number) => {
    if (!lyricsWin || e.sender !== lyricsWin.webContents || !Number.isFinite(h)) return
    const height = Math.round(Math.min(520, Math.max(40, h)))
    if (height === lyricsHeight) return
    lyricsHeight = height
    setLyricsBounds()
  })
  // locked: the window lets the mouse through, but the unlock button under the pointer takes it
  ipcMain.on('lyrics:interactive', (e, on: boolean) => {
    if (!lyricsWin || e.sender !== lyricsWin.webContents || !style().locked) return
    lyricsWin.setIgnoreMouseEvents(!on, { forward: true })
  })
  // its sides dragged (lyrics.html): the width from where the drag began, kept between the limits;
  // the left side moves the window too, and along the bottom it stays centred
  let dragFrom: Place | null = null
  ipcMain.on('lyrics:resize', (e, edge: 'left' | 'right' | 'end', dx: number) => {
    if (!lyricsWin || !lyricsPlace || e.sender !== lyricsWin.webContents) return
    if (edge === 'end') {
      dragFrom = null
      return saveLyricsPlace()
    }
    if (!Number.isFinite(dx)) return
    dragFrom ??= lyricsPlace
    const grow = style().bottom ? 2 * (edge === 'left' ? -dx : dx) : edge === 'left' ? -dx : dx
    const width = Math.round(Math.min(lyricsMax(), Math.max(LYRICS_MIN, dragFrom.width + grow)))
    const x = style().bottom ? dragFrom.x - Math.round((width - dragFrom.width) / 2) : edge === 'left' ? dragFrom.x + dragFrom.width - width : dragFrom.x
    lyricsPlace = { ...lyricsPlace, x, width }
    setLyricsBounds()
  })
  ipcMain.on('lyrics:menu', (e) => {
    if (!lyricsWin || e.sender !== lyricsWin.webContents) return
    Menu.buildFromTemplate([
      ...lyricsMenuItems(),
      { type: 'separator' },
      { label: '넓게', click: () => resizeLyrics(120) },
      { label: '좁게', click: () => resizeLyrics(-120) },
      { label: '미니 플레이어', click: openMini },
      { label: '가사 끄기', click: closeLyrics },
    ]).popup({ window: lyricsWin })
  })
  ipcMain.on('lyrics:command', (e, cmd: string) => {
    if (!lyricsWin || e.sender !== lyricsWin.webContents) return
    const s = style()
    if (cmd === 'restore') openMini()
    else if (cmd === 'wider' || cmd === 'narrower') resizeLyrics(cmd === 'wider' ? 80 : -80)
    else if (cmd === 'bigger' || cmd === 'smaller') setStyle({ size: Math.min(SIZES.length - 1, Math.max(0, s.size + (cmd === 'bigger' ? 1 : -1))) })
    else if (cmd === 'lock' || cmd === 'unlock') setStyle({ locked: cmd === 'lock' })
    else if (cmd === 'bottom') setStyle({ bottom: !s.bottom })
    else if (cmd === 'close') closeLyrics()
  })
  // the page's lyrics line and theme colours (the mini player shows them), and its mini player button
  ipcMain.on('muz:lyric', (e, l: Lyric) => {
    if (e.sender !== win?.webContents) return
    lyric = l && typeof l === 'object' ? { prev: String(l.prev ?? ''), now: String(l.now ?? ''), next: String(l.next ?? ''), synced: !!l.synced } : null
    lyricsWin?.webContents.send('lyrics:lyric', lyric)
    lyricsVisibility()
  })
  ipcMain.on('muz:theme', (e, c: Record<string, string>) => {
    if (e.sender !== win?.webContents || !c || typeof c !== 'object') return
    // colours only (#hex, rgb(), oklch()…): the mini page puts them in its CSS
    colors = Object.fromEntries(Object.entries(c).filter(([k, v]) => /^[a-z0-9-]{1,20}$/.test(k) && typeof v === 'string' && /^[#a-z0-9(),.%\s/-]{1,60}$/i.test(v)))
    mini?.webContents.send('mini:theme', colors)
    lyricsWin?.webContents.send('lyrics:theme', colors)
    if (colors.bg) mini?.setBackgroundColor(colors.bg)
  })
  ipcMain.on('muz:windows', (e) => {
    if (e.sender === win?.webContents) tellWindows()
  })
  ipcMain.on('muz:bars', (e, b: { look?: unknown; bars?: unknown; colors?: unknown } | null) => {
    if (e.sender !== win?.webContents || !mini) return
    const ok = b && Array.isArray(b.bars) && b.bars.length <= 64
    mini.webContents.send('mini:bars', ok ? {
      look: b.look === 'bars' ? 'bars' : 'dots',
      bars: (b.bars as unknown[]).map((x) => Math.min(1, Math.max(0, Number(x) || 0))),
      colors: Array.isArray(b.colors) ? b.colors.slice(0, 64).map(String) : null, // (a canvas fill: anything else is ignored)
    } : null)
  })
  ipcMain.on('muz:mini', (e) => {
    if (e.sender === win?.webContents) toggleMini()
  })
}

// ---- start ----
app.on('second-instance', focusWindow)
app.on('activate', focusWindow) // a Mac: the Dock icon
app.on('before-quit', () => (quitting = true))
app.on('will-quit', () => globalShortcut.unregisterAll())
app.on('window-all-closed', () => {
  if (quitting || (!isMac && !settings().closeToTray)) app.quit() // a Mac keeps running, as Mac apps do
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
  // the saved server's page starts loading while the server is checked, not after (one wait fewer
  // at every start); a check that fails puts the connect page in its place
  const saved = settings().servers[0]
  if (saved) {
    server = { ok: true, origin: saved }
    void win?.loadURL(saved + '/')
  }
  const found = await firstReachable()
  if (found) {
    openServer(found, found.origin === saved)
    if (settings().mini) toggleMini()
    if (!atLeast(found.version, MIN_SERVER)) console.warn(`server ${found.version}: tray and shortcuts need ${MIN_SERVER}`)
  } else showConnect(settings().servers.length ? 'unreachable' : undefined)
})
