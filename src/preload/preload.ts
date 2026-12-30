import { contextBridge, ipcRenderer } from 'electron'

// The bridge, in the pages the app shows:
//  - on the server's web app: window.muzNative (src/native.ts there reports what plays and runs
//    the tray's and shortcuts' commands);
//  - on the connection screen: window.muzConnect;
//  - in the mini player: window.muzMini;
//  - in the lyrics window beside it: window.muzLyrics.
// Nothing else of Node or Electron reaches the pages (contextIsolation, sandbox).

type Command = 'toggle' | 'next' | 'prev'

if (location.protocol === 'file:' && location.pathname.endsWith('/lyrics.html')) {
  contextBridge.exposeInMainWorld('muzLyrics', {
    command: (cmd: 'restore' | 'close' | 'wider' | 'narrower' | 'bigger' | 'smaller' | 'lock' | 'unlock' | 'bottom') => ipcRenderer.send('lyrics:command', cmd),
    menu: () => ipcRenderer.send('lyrics:menu'),
    resize: (edge: 'left' | 'right' | 'end', dx: number) => ipcRenderer.send('lyrics:resize', edge, dx),
    interactive: (on: boolean) => ipcRenderer.send('lyrics:interactive', on),
    onStyle: (handler: (s: unknown) => void) => ipcRenderer.on('lyrics:style', (_e, s) => handler(s)),
    height: (h: number) => ipcRenderer.send('lyrics:height', h),
    onLyric: (handler: (l: unknown) => void) => ipcRenderer.on('lyrics:lyric', (_e, l) => handler(l)),
    onLines: (handler: (lines: number) => void) => ipcRenderer.on('lyrics:lines', (_e, n) => handler(n)),
    onMode: (handler: (mode: 'panel' | 'float') => void) => ipcRenderer.on('lyrics:mode', (_e, m) => handler(m)),
    onTheme: (handler: (c: Record<string, string> | null) => void) => ipcRenderer.on('lyrics:theme', (_e, c) => handler(c)),
    onResized: (handler: () => void) => ipcRenderer.on('lyrics:resized', () => handler()),
  })
} else if (location.protocol === 'file:' && location.pathname.endsWith('/mini.html')) {
  contextBridge.exposeInMainWorld('muzMini', {
    command: (cmd: 'toggle' | 'next' | 'prev' | 'open' | 'close' | 'lyrics' | 'minimize' | 'video') => ipcRenderer.send('mini:command', cmd),
    seek: (seconds: number) => ipcRenderer.send('mini:seek', seconds),
    onState: (handler: (s: unknown) => void) => ipcRenderer.on('mini:state', (_e, s) => handler(s)),
    onBars: (handler: (b: unknown) => void) => ipcRenderer.on('mini:bars', (_e, b) => handler(b)),
    onLyric: (handler: (l: unknown) => void) => ipcRenderer.on('mini:lyric', (_e, l) => handler(l)),
    onLyricsShown: (handler: (lines: number) => void) => ipcRenderer.on('mini:lyricsShown', (_e, lines) => handler(lines)),
    onTheme: (handler: (c: Record<string, string> | null) => void) => ipcRenderer.on('mini:theme', (_e, c) => handler(c)),
    // the cover's look (cover | cd | vinyl | cassette), shared with the player page
    coverLook: (look: string) => ipcRenderer.send('mini:coverLook', look),
    onCoverLook: (handler: (look: string) => void) => ipcRenderer.on('mini:coverLook', (_e, look) => handler(look)),
  })
} else if (location.protocol === 'file:') {
  contextBridge.exposeInMainWorld('muzConnect', {
    state: () => ipcRenderer.invoke('connect:state'),
    probe: (address: string) => ipcRenderer.invoke('connect:probe', address),
    open: (address: string) => ipcRenderer.invoke('connect:open', address),
    trust: (host: string, fingerprint: string) => ipcRenderer.invoke('connect:trust', host, fingerprint),
    forget: (origin: string) => ipcRenderer.invoke('connect:forget', origin),
    saveSettings: (change: unknown) => ipcRenderer.invoke('connect:settings', change),
  })
} else {
  const windows = process.platform === 'win32'
  const updates = windows || process.platform === 'darwin' // a Mac since 0.5.0
  contextBridge.exposeInMainWorld('muzNative', {
    platform: windows ? 'windows' : process.platform === 'darwin' ? 'mac' : process.platform,
    version: (process.argv.find((a) => a.startsWith('--muz-version=')) ?? '').slice('--muz-version='.length),
    arch: process.arch, // which Mac zip an update takes
    /** What plays now (the tray's tooltip and menu, the taskbar's progress, the mini player). */
    state: (s: { title: string; artist: string; playing: boolean; position: number; duration: number; cover?: string }) => ipcRenderer.send('muz:state', s),
    /** Since 0.6.0: the mini player's lyrics and colours, and opening it from the page. */
    lyric: (l: { prev?: string; now: string; next: string; synced: boolean } | null) => ipcRenderer.send('muz:lyric', l),
    theme: (colors: Record<string, string>) => ipcRenderer.send('muz:theme', colors),
    toggleMini: () => ipcRenderer.send('muz:mini'),
    /** Since 0.7.6: which windows can be seen (now and at every change), and the mini player's bars
     *  moving with the music. */
    onWindows: (handler: (w: { main: boolean; mini: boolean }) => void) => {
      ipcRenderer.removeAllListeners('muz:windows')
      ipcRenderer.on('muz:windows', (_e, w) => handler(w))
      ipcRenderer.send('muz:windows')
    },
    bars: (b: { look: 'dots' | 'bars'; bars: number[]; colors: string[] | null } | null) => ipcRenderer.send('muz:bars', b),
    // downloads the installer (a Mac: the zip) at this address (the server's latest release), installs
    // it and restarts in the new version; progress (0..1) to onUpdateProgress. Since app 0.3.0 (a Mac: 0.5.0).
    ...(updates
      ? {
          update: (url: string) => ipcRenderer.invoke('muz:update', url),
          onUpdateProgress: (handler: (fraction: number) => void) => {
            ipcRenderer.removeAllListeners('muz:update-progress')
            ipcRenderer.on('muz:update-progress', (_e, f: number) => handler(f))
          },
        }
      : {}),
    /** Since 0.7.8: the mini player's time line was pressed: go there (seconds; in a book, of the whole
     *  book). The page says it can in state(): seekable. */
    onSeek: (handler: (seconds: number) => void) => {
      ipcRenderer.removeAllListeners('muz:seek')
      ipcRenderer.on('muz:seek', (_e, seconds: number) => handler(seconds))
    },
    /** Since 0.8.3: the cover's look (cover | cd | vinyl | cassette), the same on the player page and in
     *  the mini player: the page tells it at every change, and hears a press on the mini player's cover. */
    coverLook: (look: string) => ipcRenderer.send('muz:coverLook', look),
    onCoverLook: (handler: (look: string) => void) => {
      ipcRenderer.removeAllListeners('muz:coverLook')
      ipcRenderer.on('muz:coverLook', (_e, look: string) => handler(look))
    },
    /** Commands from the tray and the global shortcuts. */
    onCommand: (handler: (cmd: Command) => void) => {
      ipcRenderer.removeAllListeners('muz:command')
      ipcRenderer.on('muz:command', (_e, cmd: Command) => handler(cmd))
    },
  })
}
