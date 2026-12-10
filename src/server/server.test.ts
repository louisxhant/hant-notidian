import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { mkdtempSync, readFileSync, writeFileSync, mkdirSync, symlinkSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { startServer, serverConfig, reviveArgs, changedPath, byteRange, type WebServer } from './index'
import { CHANNELS } from '../preload/channels'

let ws: string
let srv: WebServer
const KEY = 'k-123'

async function call(channel: string, args: unknown[] = [], headers: Record<string, string> = {}): Promise<{ status: number; body: any }> {
  const r = await fetch(`${srv.url()}/api/${channel}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Notidian-Key': KEY, ...headers },
    body: JSON.stringify({ args })
  })
  return { status: r.status, body: await r.json() }
}
const ok = async (channel: string, args: unknown[] = []) => {
  const r = await call(channel, args)
  if (r.status !== 200) throw new Error(`${channel}: ${r.body.error}`)
  return r.body.value
}

beforeEach(async () => {
  ws = mkdtempSync(join(tmpdir(), 'nws-'))
  const web = mkdtempSync(join(tmpdir(), 'nweb-'))
  mkdirSync(join(web, 'assets'))
  writeFileSync(join(web, 'index.html'), '<!doctype html><title>Notidian</title>')
  writeFileSync(join(web, 'assets', 'a.js'), 'console.log(1)')
  writeFileSync(join(ws, 'Chao.md'), '# Chào\n\nxin chào\n')
  srv = await startServer({ ...serverConfig({ NOTIDIAN_WORKSPACE: ws, NOTIDIAN_DATA: mkdtempSync(join(tmpdir(), 'ndata-')), NOTIDIAN_WEB: web, NOTIDIAN_KEY: KEY, NOTIDIAN_USER: 'đại ca' }), port: 0 })
})
afterEach(async () => { await srv.close() })

describe('web server', () => {
  it('has a handler for every window.api method the page calls', () => {
    const preload = readFileSync(join(__dirname, '..', 'preload', 'index.ts'), 'utf8')
    const used = [...preload.matchAll(/^ {2}(\w+): .*ipcRenderer\.invoke\('([^']+)'/gm)].map((m) => [m[1], m[2]])
    expect(Object.entries(CHANNELS).sort()).toEqual(used.sort())
    for (const ch of Object.values(CHANNELS)) expect(srv.core.handlers[ch], ch).toBeTypeOf('function')
  })

  it('reads and writes pages through the API', async () => {
    expect((await ok('pages:list')).map((p: { path: string }) => p.path)).toEqual(['Chao.md'])
    await ok('pages:write', ['Chao.md', { title: 'Chào' }, 'sửa từ web\n'])
    expect(readFileSync(join(ws, 'Chao.md'), 'utf8')).toContain('sửa từ web')
    expect((await ok('pages:read', ['Chao.md'])).body).toContain('sửa từ web')
    expect(await ok('comments:who')).toBe('đại ca')
  })

  it('runs databases, search and comments', async () => {
    const db = await ok('db:create', [{ name: 'Việc', columns: [{ id: 'title', name: 'Tên', type: 'text' }] }])
    await ok('db:addRow', [db])
    const read = await ok('db:read', [db])
    expect(read.rows).toHaveLength(1)
    const hits = await ok('search:query', ['xin'])
    expect(hits.length).toBeGreaterThan(0)
    const threads = await ok('comments:add', ['Chao.md', '', 'góp ý'])
    expect(threads[0].messages[0].who).toBe('đại ca')
  })

  it('saves attachments sent as base64 and serves workspace files, never hidden ones', async () => {
    const png = Buffer.from('89504e470d0a1a0a', 'hex')
    const a = await ok('attach:save', ['Chao.md', 'ảnh.png', { __bytes: png.toString('base64') }])
    const r = await fetch(`${srv.url()}/files/${a.path.split('/').map(encodeURIComponent).join('/')}`, { headers: { 'X-Notidian-Key': KEY } })
    expect(r.status).toBe(200)
    expect(r.headers.get('content-security-policy')).toContain('sandbox')
    expect(r.headers.get('content-security-policy')).toContain("media-src 'self'") // audio/video play in the browser's own viewer
    expect(Buffer.from(await r.arrayBuffer())).toEqual(png)
    const md = await fetch(`${srv.url()}/files/Chao.md`, { headers: { 'X-Notidian-Key': KEY } })
    expect(md.status).toBe(200) // any file opens; not an image/PDF/text: handed over as a download
    expect(md.headers.get('content-disposition')).toMatch(/^attachment/)
    const hidden = await fetch(`${srv.url()}/files/.workspace/config.json`, { headers: { 'X-Notidian-Key': KEY } })
    expect(hidden.status).toBe(403)
    const out = await fetch(`${srv.url()}/files/..%2F..%2Fetc%2Fx.png`, { headers: { 'X-Notidian-Key': KEY } })
    expect(out.status).toBe(403)
    // an attachments folder an export keeps hidden is served; a hidden file or a .git folder never is
    mkdirSync(join(ws, '.attachments'))
    mkdirSync(join(ws, '.git'))
    writeFileSync(join(ws, '.attachments', 'h.png'), png)
    writeFileSync(join(ws, '.env'), 'KEY=x')
    writeFileSync(join(ws, '.git', 'x.png'), png)
    const get = (p: string) => fetch(`${srv.url()}/files/${p}`, { headers: { 'X-Notidian-Key': KEY } }).then((x) => x.status)
    expect(await get('.attachments/h.png')).toBe(200)
    expect(await get('.env')).toBe(403)
    expect(await get('.git/x.png')).toBe(403)
  })

  it('serves byte ranges (audio/video seek) and never follows a link out of the workspace', async () => {
    writeFileSync(join(ws, 'clip.mp4'), '0123456789')
    const r = await fetch(`${srv.url()}/files/clip.mp4`, { headers: { 'X-Notidian-Key': KEY, Range: 'bytes=2-5' } })
    expect(r.status).toBe(206)
    expect(r.headers.get('content-range')).toBe('bytes 2-5/10')
    expect(await r.text()).toBe('2345')
    const whole = await fetch(`${srv.url()}/files/clip.mp4`, { headers: { 'X-Notidian-Key': KEY } })
    expect(whole.status).toBe(200)
    expect(whole.headers.get('accept-ranges')).toBe('bytes')
    const bad = await fetch(`${srv.url()}/files/clip.mp4`, { headers: { 'X-Notidian-Key': KEY, Range: 'bytes=20-' } })
    expect(bad.status).toBe(416)
    const outside = mkdtempSync(join(tmpdir(), 'nout-'))
    writeFileSync(join(outside, 'secret.txt'), 'bí mật')
    symlinkSync(join(outside, 'secret.txt'), join(ws, 'link.txt'))
    const leak = await fetch(`${srv.url()}/files/link.txt`, { headers: { 'X-Notidian-Key': KEY } })
    expect(leak.status).toBe(403)
  })

  it('saves a text file sent without a base version (a copy kept after a failed save)', async () => {
    writeFileSync(join(ws, 'bản sao.txt'), '')
    // JSON turns an omitted base into null: that is not a version to compare with
    await ok('files:writeText', ['bản sao.txt', 'chữ chưa lưu', null, false, { bom: false, crlf: false }])
    expect(readFileSync(join(ws, 'bản sao.txt'), 'utf8')).toBe('chữ chưa lưu')
    await ok('files:writeText', ['bản sao.txt', 'lần hai'])
    expect(readFileSync(join(ws, 'bản sao.txt'), 'utf8')).toBe('lần hai')
  })

  it('reads one byte range header', () => {
    expect(byteRange('bytes=0-', 10)).toEqual({ start: 0, end: 9 })
    expect(byteRange('bytes=-3', 10)).toEqual({ start: 7, end: 9 })
    expect(byteRange('bytes=4-100', 10)).toEqual({ start: 4, end: 9 })
    expect(byteRange('bytes=10-', 10)).toBe('bad')
    expect(byteRange('bytes=0-1,4-5', 10)).toBeUndefined()
    expect(byteRange(undefined, 10)).toBeUndefined()
    expect(byteRange('bytes=0-', 0)).toBeUndefined() // an empty file: sent whole, not refused with 416
  })

  it('hands exports over as one-time downloads', async () => {
    await ok('db:create', [{ name: 'Sổ', columns: [{ id: 'title', name: 'Tên', type: 'text' }] }])
    const r = await ok('db:exportCsv', ['Sổ'])
    expect(r.file).toMatch(/^download\/[\w-]+\/S%E1%BB%95\.csv$/)
    const d = await fetch(`${srv.url()}/${r.file}`, { headers: { 'X-Notidian-Key': KEY } })
    expect(d.status).toBe(200)
    expect(d.headers.get('content-disposition')).toMatch(/^attachment;/)
    expect(await d.text()).toContain('Tên')
    expect((await fetch(`${srv.url()}/${r.file}`, { headers: { 'X-Notidian-Key': KEY } })).status).toBe(404)
  })

  it('imports an uploaded CSV in place of the file dialog', async () => {
    const r = await fetch(`${srv.url()}/api/db:importCsv`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/octet-stream', 'X-Notidian-Key': KEY, 'X-Notidian-Args': encodeURIComponent(JSON.stringify([null, 'Nhập'])), 'X-Notidian-File': 'a.csv' },
      body: 'Tên,Điểm\nmột,1\nhai,2\n'
    })
    const body = await r.json()
    expect(r.status, body.error).toBe(200)
    expect(body.value.rows).toBe(2)
  })

  it('keeps the workspace fixed and refuses desktop-only actions', async () => {
    expect(await ok('workspace:current')).toBe(ws)
    expect((await call('workspace:open', ['/tmp'])).status).toBe(500)
    expect((await call('workspace:choose')).body.error).toMatch(/web/)
    expect((await call('shell:reveal', ['Chao.md'])).body.error).toMatch(/web/)
  })

  it('refuses requests without the key, other methods and form posts', async () => {
    expect((await call('pages:list', [], { 'X-Notidian-Key': 'sai' })).status).toBe(403)
    const form = await fetch(`${srv.url()}/api/pages:list`, { method: 'POST', headers: { 'X-Notidian-Key': KEY, 'Content-Type': 'application/x-www-form-urlencoded' }, body: 'a=1' })
    expect(form.status).toBe(415)
    expect((await fetch(`${srv.url()}/api/pages:list`, { headers: { 'X-Notidian-Key': KEY } })).status).toBe(405)
    expect((await call('nope:nope')).status).toBe(404)
  })

  it('tells the other open pages, not the writer, about a change', async () => {
    const listen = async (client: string) => {
      const ctl = new AbortController()
      const r = await fetch(`${srv.url()}/events?client=${client}`, { headers: { 'X-Notidian-Key': KEY }, signal: ctl.signal })
      const reader = r.body!.getReader()
      let text = ''
      const pump = (async () => { try { for (;;) { const { value, done } = await reader.read(); if (done) break; text += new TextDecoder().decode(value) } } catch { /* aborted */ } })()
      return { text: () => text, stop: async () => { ctl.abort(); await pump } }
    }
    const a = await listen('A')
    const b = await listen('B')
    await new Promise((r) => setTimeout(r, 50))
    const w = await call('pages:write', ['Chao.md', {}, 'mới\n'], { 'X-Notidian-Client': 'A' })
    expect(w.status).toBe(200)
    await call('pages:read', ['Chao.md'], { 'X-Notidian-Client': 'A' })
    await new Promise((r) => setTimeout(r, 100))
    expect(b.text()).toContain('"kind":"page-changed","path":"Chao.md"')
    expect(a.text()).not.toContain('page-changed')
    expect(b.text().match(/page-changed/g)).toHaveLength(1) // reads are not news
    await a.stop(); await b.stop()
  })

  it('moving or renaming the attachments folder points new attachments at its new place', async () => {
    mkdirSync(join(ws, 'assets'))
    mkdirSync(join(ws, 'Kho'))
    writeFileSync(join(ws, 'assets', 'x.png'), 'png')
    expect(await ok('files:move', ['assets', 'Kho'])).toBe('Kho/assets')
    expect((await ok('config:read')).attachments).toBe('Kho/assets/')
    await ok('pages:rename', ['Kho', 'Lưu trữ'])
    expect((await ok('config:read')).attachments).toBe('Lưu trữ/assets/')
  })
  it('an unreadable workspace config is never overwritten with defaults when the attachments folder moves', async () => {
    mkdirSync(join(ws, 'assets'))
    mkdirSync(join(ws, '.workspace'), { recursive: true })
    writeFileSync(join(ws, '.workspace', 'config.json'), '{"linkStyle": "markdown",') // half-synced
    expect(await ok('pages:rename', ['assets', 'tệp'])).toBe('tệp')
    expect(readFileSync(join(ws, '.workspace', 'config.json'), 'utf8')).toBe('{"linkStyle": "markdown",')
  })
  it('runs two moves started together one after the other, so both rewrite every link (desktop calls handlers directly)', async () => {
    mkdirSync(join(ws, 'A'))
    mkdirSync(join(ws, 'C'))
    mkdirSync(join(ws, 'X'))
    mkdirSync(join(ws, 'Y'))
    writeFileSync(join(ws, 'A', 'a.md'), '# A\n')
    writeFileSync(join(ws, 'C', 'p.md'), '[a](../A/a.md)\n')
    const h = srv.core.handlers
    await Promise.all([h['files:move']('A', 'X'), h['files:move']('C', 'Y')])
    expect(readFileSync(join(ws, 'Y', 'C', 'p.md'), 'utf8')).toBe('[a](../../X/A/a.md)\n')
  })
  it('runs saves from several pages one at a time', async () => {
    const saves = await Promise.all(Array.from({ length: 12 }, (_, i) => call('pages:write', ['Chao.md', {}, `bản ${i}\n`])))
    expect(saves.map((r) => r.status)).toEqual(Array(12).fill(200))
    expect(readFileSync(join(ws, 'Chao.md'), 'utf8')).toContain('bản 11')
  })

  it('names the row file for row edits', () => {
    expect(changedPath('db:updateCell', ['Việc', 'row-1', 'title', 'x'])).toBe('Việc/row-1.md')
    expect(changedPath('db:updateCell', ['HKB/Tasks', 'task-1', 'status', 'done'])).toBe('HKB/Tasks') // a property: not the page text
    expect(changedPath('pages:read', ['a.md'])).toBeNull()
    expect(changedPath('snapshot:create', [])).toBe('')
  })

  it('serves the web build, falling back to index.html', async () => {
    const asset = await fetch(`${srv.url()}/assets/a.js`, { headers: { 'X-Notidian-Key': KEY } })
    expect(asset.headers.get('cache-control')).toContain('immutable')
    const page = await fetch(`${srv.url()}/some/route`, { headers: { 'X-Notidian-Key': KEY } })
    expect(await page.text()).toContain('<title>Notidian</title>')
  })
})

describe('reviveArgs', () => {
  it('turns base64 markers into bytes and leaves the rest', () => {
    const [a, b] = reviveArgs([{ __bytes: Buffer.from('hi').toString('base64') }, { x: 1 }])
    expect(Buffer.from(a as Uint8Array).toString()).toBe('hi')
    expect(b).toEqual({ x: 1 })
  })
})
