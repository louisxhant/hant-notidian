// Renders build/icon.svg into build/icons/<size>.png and builds build/icon.ico (PNG entries).
// Needs Playwright's Chromium: node scripts/make-icons.mjs
import { createRequire } from 'module'
const { chromium } = createRequire(import.meta.url)('playwright')
import { readFileSync, writeFileSync, mkdirSync } from 'fs'
import { fileURLToPath } from 'url'
import { dirname, join } from 'path'

const root = join(dirname(fileURLToPath(import.meta.url)), '..', 'build')
const svg = readFileSync(join(root, 'icon.svg'), 'utf8')
const SIZES = [16, 24, 32, 48, 64, 128, 256]
mkdirSync(join(root, 'icons'), { recursive: true })

const browser = await chromium.launch()
const pngs = new Map()
for (const size of SIZES) {
  const page = await browser.newPage({ viewport: { width: size, height: size }, deviceScaleFactor: 1 })
  await page.setContent(`<style>html,body{margin:0;background:transparent}svg{display:block;width:${size}px;height:${size}px}</style>${svg}`)
  const png = await page.screenshot({ omitBackground: true, clip: { x: 0, y: 0, width: size, height: size } })
  writeFileSync(join(root, 'icons', `${size}.png`), png)
  pngs.set(size, png)
  await page.close()
}
await browser.close()

// ICO container: 6-byte header, 16-byte entry per image, then the PNG data (Windows Vista and later)
const head = Buffer.alloc(6)
head.writeUInt16LE(1, 2)
head.writeUInt16LE(SIZES.length, 4)
let offset = 6 + 16 * SIZES.length
const entries = []
for (const size of SIZES) {
  const e = Buffer.alloc(16)
  e.writeUInt8(size === 256 ? 0 : size, 0)
  e.writeUInt8(size === 256 ? 0 : size, 1)
  e.writeUInt16LE(1, 4) // planes
  e.writeUInt16LE(32, 6) // bits per pixel
  e.writeUInt32LE(pngs.get(size).length, 8)
  e.writeUInt32LE(offset, 12)
  offset += pngs.get(size).length
  entries.push(e)
}
writeFileSync(join(root, 'icon.ico'), Buffer.concat([head, ...entries, ...SIZES.map((s) => pngs.get(s))]))
writeFileSync(join(root, 'icon.png'), pngs.get(256))
console.log('wrote', SIZES.map((s) => `${s}.png`).join(', '), 'and icon.ico')
