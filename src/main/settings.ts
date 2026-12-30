import { app } from 'electron'
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'

// What the app remembers, in %APPDATA%\muzplayer\settings.json (a Mac: ~/Library/Application Support/muzplayer): the servers (tried in order), the
// window, the shortcuts and a few choices. Written whole on each change (a small file).

export interface Shortcuts {
  enabled: boolean
  toggle: string
  next: string
  prev: string
  mini: string // the mini player, on and off
}

/** How the lyrics window looks and behaves (its right-click menu, the tray's 가사 창 menu). */
export interface LyricsStyle {
  size: number // 0..4: the text's size, 80% … 170%
  opacity: number // the whole window: 1, 0.8, 0.6, 0.4
  floatMinimized: boolean // while the mini player is minimized: the lines only, floating (off: the window stays as it is)
  backdrop: 0 | 1 | 2 // floating: no background, a light one, a dark one (to read over a busy screen)
  panelAlpha: number // beside the mini player: how much of its background shows (1 … 0.05; 0: the lines only)
  color: string // the line being sung: 'theme' (the page's accent), a #hex, or 'grad:<name>' (a gradient)
  locked: boolean // clicks go through it to what is under (a small unlock button shows on hover)
  hideNoLyrics: boolean // hidden while the song has no synced lyrics
  hidePaused: boolean // hidden while paused
  bottom: boolean // laid along the bottom of the screen, wide and centred
}

export const DEFAULT_LYRICS_STYLE: LyricsStyle = { size: 1, opacity: 1, floatMinimized: false, backdrop: 0, panelAlpha: 1, color: 'theme', locked: false, hideNoLyrics: true, hidePaused: false, bottom: false }

export interface Settings {
  servers: string[] // the one server's origin ("http://192.168.0.10:8000"); a list for older settings files
  bounds: { x?: number; y?: number; width: number; height: number; maximized: boolean }
  closeToTray: boolean // the window's X hides it; the music plays on (tray → quit to stop)
  trayHintShown: boolean // the "still playing in the tray" notice, once
  shortcuts: Shortcuts
  mini: boolean // the mini player was open at quit: open it again
  miniBounds: { x: number; y: number; width?: number; height?: number } | null // its place and the size it was given
  miniLyricsLines: 0 | 1 | 2 | 3 // the lyrics window beside the mini player: off, the line sung, with the next, or with the one before too
  coverLook: string // the mini player's cover: cover | cd | vinyl | cassette (the same as the player page's)
  lyricsBounds: { x: number; y: number; width: number } | null // where the lyrics window was
  lyricsBottom: { x: number; y: number; width: number } | null // along the bottom of the screen: where it was dragged to there (y: its bottom edge)
  minimizeToMini: boolean // Windows: minimizing the player hides it and leaves the mini player (in the taskbar)
  lyricsStyle: LyricsStyle
  trustedCerts: Record<string, string> // host -> certificate fingerprint the user trusted (self-signed LAN https)
}

// On a Mac ⌃⌥Space switches the input source (한/영) and ⌘⌥←/→ switch browser tabs: ⌃⌥⌘ there
export const DEFAULT_SHORTCUTS: Shortcuts =
  process.platform === 'darwin'
    ? { enabled: true, toggle: 'Ctrl+Alt+Cmd+Space', next: 'Ctrl+Alt+Cmd+Right', prev: 'Ctrl+Alt+Cmd+Left', mini: 'Ctrl+Alt+Cmd+M' }
    : { enabled: true, toggle: 'Ctrl+Alt+Space', next: 'Ctrl+Alt+Right', prev: 'Ctrl+Alt+Left', mini: 'Ctrl+Alt+M' }

const DEFAULTS: Settings = {
  servers: [],
  bounds: { width: 1280, height: 820, maximized: false },
  closeToTray: true,
  trayHintShown: false,
  shortcuts: DEFAULT_SHORTCUTS,
  mini: false,
  miniBounds: null,
  miniLyricsLines: 2,
  coverLook: 'cover',
  lyricsBounds: null,
  lyricsBottom: null,
  minimizeToMini: process.platform === 'win32',
  lyricsStyle: DEFAULT_LYRICS_STYLE,
  trustedCerts: {},
}

const file = () => join(app.getPath('userData'), 'settings.json')
let cache: Settings | null = null

export function settings(): Settings {
  if (cache) return cache
  try {
    const saved = JSON.parse(readFileSync(file(), 'utf8')) as Partial<Settings> & { miniLyrics?: boolean }
    // 0.6.0 kept lyrics on or off
    if (saved.miniLyricsLines === undefined && saved.miniLyrics === false) saved.miniLyricsLines = 0
    if (![0, 1, 2, 3].includes(saved.miniLyricsLines as number)) delete saved.miniLyricsLines
    delete saved.miniLyrics
    cache = { ...DEFAULTS, ...saved, servers: (saved.servers ?? []).slice(0, 1), shortcuts: { ...DEFAULT_SHORTCUTS, ...saved.shortcuts }, lyricsStyle: { ...DEFAULT_LYRICS_STYLE, ...saved.lyricsStyle }, bounds: { ...DEFAULTS.bounds, ...saved.bounds } }
  } catch {
    cache = structuredClone(DEFAULTS)
  }
  return cache
}

export function update(change: Partial<Settings>): Settings {
  cache = { ...settings(), ...change }
  const path = file()
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path + '.tmp', JSON.stringify(cache, null, 2))
  renameSync(path + '.tmp', path) // never a half-written file
  return cache
}

/** "nas.local:8000" -> "http://nas.local:8000"; anything that isn't an http(s) address -> null. */
export function normalizeServer(input: string): string | null {
  let text = input.trim()
  if (!text) return null
  if (!/^https?:\/\//i.test(text)) text = 'http://' + text
  try {
    const url = new URL(text)
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return null
    return url.origin
  } catch {
    return null
  }
}
