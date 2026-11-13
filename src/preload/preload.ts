import { contextBridge, ipcRenderer } from 'electron'

// The bridge, in both pages the window shows:
//  - on the server's web app: window.muzNative (src/native.ts there reports what plays and runs
//    the tray's and shortcuts' commands);
//  - on the connection screen: window.muzConnect.
// Nothing else of Node or Electron reaches the pages (contextIsolation, sandbox).

type Command = 'toggle' | 'next' | 'prev'

if (location.protocol === 'file:') {
  contextBridge.exposeInMainWorld('muzConnect', {
    state: () => ipcRenderer.invoke('connect:state'),
    probe: (address: string) => ipcRenderer.invoke('connect:probe', address),
    open: (address: string) => ipcRenderer.invoke('connect:open', address),
    trust: (host: string, fingerprint: string) => ipcRenderer.invoke('connect:trust', host, fingerprint),
    forget: (origin: string) => ipcRenderer.invoke('connect:forget', origin),
    saveSettings: (change: unknown) => ipcRenderer.invoke('connect:settings', change),
  })
} else {
  contextBridge.exposeInMainWorld('muzNative', {
    platform: 'windows',
    version: (process.argv.find((a) => a.startsWith('--muz-version=')) ?? '').slice('--muz-version='.length),
    /** What plays now (the tray's tooltip and menu, the taskbar's progress). */
    state: (s: { title: string; artist: string; playing: boolean; position: number; duration: number }) => ipcRenderer.send('muz:state', s),
    /** Downloads the installer at this address (the server's latest release), installs it and
     *  restarts in the new version; progress (0..1) to onUpdateProgress. Since app 0.3.0. */
    update: (url: string) => ipcRenderer.invoke('muz:update', url),
    onUpdateProgress: (handler: (fraction: number) => void) => {
      ipcRenderer.removeAllListeners('muz:update-progress')
      ipcRenderer.on('muz:update-progress', (_e, f: number) => handler(f))
    },
    /** Commands from the tray and the global shortcuts. */
    onCommand: (handler: (cmd: Command) => void) => {
      ipcRenderer.removeAllListeners('muz:command')
      ipcRenderer.on('muz:command', (_e, cmd: Command) => handler(cmd))
    },
  })
}
