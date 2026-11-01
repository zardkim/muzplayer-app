// The connection page (HTML, CSS, its script) goes next to the compiled main process.
import { cpSync, mkdirSync } from 'node:fs'
mkdirSync('dist/renderer', { recursive: true })
for (const f of ['connect.html', 'connect.css']) cpSync(`src/renderer/${f}`, `dist/renderer/${f}`)
cpSync('build/tray.png', 'dist/renderer/tray.png')
cpSync('build/tray@2x.png', 'dist/renderer/tray@2x.png')
cpSync('build/icon-256.png', 'dist/renderer/icon.png')
