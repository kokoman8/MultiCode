// MultiCode app and tray icons. Regenerate with npm run icon.
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { app, BrowserWindow } from 'electron'

const svg = (size, tray) => {
  const small = tray || size <= 24
  const pad = small ? 1 : 2
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 64 64">
    <defs>
      <linearGradient id="tile" x2=".8" y2="1">
        <stop stop-color="#292752"/><stop offset="1" stop-color="#0b1027"/>
      </linearGradient>
      <linearGradient id="left" x2="0" y2="1">
        <stop stop-color="#77ffdb"/><stop offset="1" stop-color="#22bbff"/>
      </linearGradient>
      <linearGradient id="right" x2="0" y2="1">
        <stop stop-color="#ff97ee"/><stop offset="1" stop-color="#9474ff"/>
      </linearGradient>
    </defs>
    <rect x="${pad}" y="${pad}" width="${64-2*pad}" height="${64-2*pad}" rx="15" fill="url(#tile)" stroke="#858bd6" stroke-opacity=".42"/>
    <g fill="none" stroke-width="${small ? 5.5 : 5}" stroke-linejoin="round" stroke-linecap="round">
      <path d="M15 22 7.5 32 15 42" stroke="url(#left)"/>
      <path d="M49 22 56.5 32 49 42" stroke="url(#right)"/>
      <path d="M22 45V19L32 34 42 19V45" stroke="#fafaff" stroke-width="6"/>
    </g>
  </svg>`
}

app.whenReady().then(async () => {
  const out = join(import.meta.dirname, '..', 'build')
  mkdirSync(out, { recursive: true })
  const window = new BrowserWindow({ show: false })
  await window.loadURL('data:text/html,<title>icon</title>')
  const draw = async (size, tray = false) => {
    const url = await window.webContents.executeJavaScript(`new Promise((done, fail) => {
      const image = new Image()
      image.onload = () => {
        const canvas = document.createElement('canvas')
        canvas.width = canvas.height = ${size}
        canvas.getContext('2d').drawImage(image, 0, 0, ${size}, ${size})
        done(canvas.toDataURL('image/png'))
      }
      image.onerror = fail
      image.src = 'data:image/svg+xml,' + encodeURIComponent(${JSON.stringify(svg(size, tray))})
    })`)
    return Buffer.from(url.split(',')[1], 'base64')
  }
  const sizes = [16, 24, 32, 48, 64, 128, 256]
  const images = []
  for (const size of sizes) images.push(await draw(size))
  const head = Buffer.alloc(6 + 16 * sizes.length)
  head.writeUInt16LE(1, 2)
  head.writeUInt16LE(sizes.length, 4)
  let offset = head.length
  sizes.forEach((size, i) => {
    const at = 6 + 16 * i
    head[at] = size === 256 ? 0 : size
    head[at + 1] = size === 256 ? 0 : size
    head.writeUInt16LE(1, at + 4)
    head.writeUInt16LE(32, at + 6)
    head.writeUInt32LE(images[i].length, at + 8)
    head.writeUInt32LE(offset, at + 12)
    offset += images[i].length
  })
  writeFileSync(join(out, 'icon.ico'), Buffer.concat([head, ...images]))
  writeFileSync(join(out, 'icon.png'), images[6])
  writeFileSync(join(out, 'tray.png'), await draw(32, true))
  app.quit()
})
