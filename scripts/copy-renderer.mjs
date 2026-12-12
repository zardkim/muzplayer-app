// The app's own pages (the connection screen, the mini player) and icons go next to the compiled main process.
import { cpSync, mkdirSync } from 'node:fs'
mkdirSync('dist/renderer', { recursive: true })
for (const f of ['connect.html', 'connect.css', 'mini.html', 'lyrics.html']) cpSync(`src/renderer/${f}`, `dist/renderer/${f}`)
for (const f of ['tray.png', 'tray@2x.png', 'trayTemplate.png', 'trayTemplate@2x.png', ...['prev', 'play', 'pause', 'next'].flatMap((n) => [`thumb-${n}.png`, `thumb-${n}@2x.png`])]) cpSync(`build/${f}`, `dist/renderer/${f}`) // a Mac: the template pair
cpSync('build/icon-256.png', 'dist/renderer/icon.png')
