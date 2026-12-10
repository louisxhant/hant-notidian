import { describe, it, expect, afterEach } from 'vitest'
import { mkdtempSync, mkdirSync, writeFileSync, existsSync, readdirSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { createServer, type Server } from 'http'
import type { AddressInfo } from 'net'
import { createHash } from 'crypto'
import { startServer, serverConfig, type WebServer } from './index'

const KEY = 'k-123'
const ver = (s: string) => createHash('sha256').update(s).digest('hex').slice(0, 12)

/** HKB's internal notes API over HTTP, holding documents in memory (hant-copy kb_notes_api.py). */
async function fakeHkb() {
  const docs = new Map<string, string>([['knowledge/index.md', '# Mục lục\n'], ['knowledge/journal.md', '# Nhật ký\n']])
  const log: { path: string; version: string | null }[] = []
  const waiting: (() => void)[] = []
  const json = (res: import('http').ServerResponse, code: number, v: unknown) => { res.writeHead(code, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(v)) }
  const put = (path: string, body: string) => { docs.set(path, body); log.push({ path, version: ver(body) }); waiting.splice(0).forEach((f) => f()) }
  const srv: Server = createServer((req, res) => {
    const url = new URL(req.url ?? '/', 'http://x')
    let raw = ''
    req.on('data', (c) => { raw += c })
    req.on('end', async () => {
      const body = raw ? JSON.parse(raw) : {}
      if (req.headers['x-notidian-key'] !== KEY) return json(res, 403, { error: 'key' })
      switch (url.pathname) {
        case '/internal/notes/index':
          return json(res, 200, { docs: [...docs].map(([path, b]) => ({ path, version: ver(b) })), tasks: [], types: [], statuses: [], priorities: [], readonly: ['knowledge/journal.md'] })
        case '/internal/notes/fetch':
          return json(res, 200, { docs: (body.docs as string[]).filter((p) => docs.has(p)).map((path) => ({ path, body: docs.get(path), version: ver(docs.get(path)!) })), tasks: [] })
        case '/internal/notes/doc': {
          if (body.path === 'knowledge/journal.md') return json(res, 403, { error: 'journal' })
          const cur = docs.get(body.path)
          if (cur !== undefined && ver(cur) !== body.expected_version) return json(res, 200, { conflict: true, version: ver(cur) })
          put(body.path, body.body)
          return json(res, 200, { version: ver(body.body) })
        }
        case '/internal/notes/changes': {
          const after = url.searchParams.get('after')
          if (after === null) return json(res, 200, { cursor: String(log.length), docs: [] })
          const from = Number(after)
          if (from === log.length && Number(url.searchParams.get('wait')) > 0) await new Promise<void>((ok) => { waiting.push(ok); setTimeout(ok, 300) })
          return json(res, 200, { cursor: String(log.length), docs: log.slice(from) })
        }
        default:
          return json(res, 404, { error: 'nope' })
      }
    })
  })
  await new Promise<void>((ok) => srv.listen(0, '127.0.0.1', ok))
  return { url: `http://127.0.0.1:${(srv.address() as AddressInfo).port}`, docs, put, close: () => new Promise<void>((ok) => { waiting.splice(0).forEach((f) => f()); srv.closeAllConnections(); srv.close(() => ok()) }) }
}

let srv: WebServer | undefined
let hkb: Awaited<ReturnType<typeof fakeHkb>> | undefined
afterEach(async () => { await srv?.close(); await hkb?.close() })

async function call(channel: string, args: unknown[] = []) {
  const r = await fetch(`${srv!.url()}/api/${channel}`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Notidian-Key': KEY }, body: JSON.stringify({ args }) })
  return { status: r.status, body: await r.json() }
}
const ok = async (channel: string, args: unknown[] = []) => {
  const r = await call(channel, args)
  if (r.status !== 200) throw new Error(`${channel}: ${r.body.error}`)
  return r.body.value
}

describe('web server with HKB documents in place (hant-notidian#86)', () => {
  it('reads and writes HKB documents in HKB, writes none to disk, and tells open pages when HKB changes one', async () => {
    hkb = await fakeHkb()
    const ws = mkdtempSync(join(tmpdir(), 'nws-'))
    const data = mkdtempSync(join(tmpdir(), 'ndata-'))
    // copies left by the old mirror leave the workspace
    mkdirSync(join(ws, 'HKB/knowledge'), { recursive: true })
    writeFileSync(join(ws, 'HKB/knowledge/journal-NOTIDIAN.md'), '# bản sao cũ\n')
    srv = await startServer({ ...serverConfig({ NOTIDIAN_WORKSPACE: ws, NOTIDIAN_DATA: data, NOTIDIAN_WEB: mkdtempSync(join(tmpdir(), 'nweb-')), NOTIDIAN_KEY: KEY, NOTIDIAN_HKB_URL: hkb.url, NOTIDIAN_HKB_POLL_S: '3600' }), port: 0 })
    expect(existsSync(join(ws, 'HKB/knowledge'))).toBe(false)
    expect(readdirSync(data).some((n) => n.startsWith('hkb-old-'))).toBe(true)

    const page = await ok('pages:read', ['HKB/knowledge/index.md'])
    expect(page).toMatchObject({ body: '# Mục lục\n', hkb: { version: ver('# Mục lục\n'), readonly: false } })
    expect((await ok('pages:read', ['HKB/knowledge/journal.md'])).hkb.readonly).toBe(true)

    const saved = await ok('pages:write', ['HKB/knowledge/index.md', {}, '# Mục lục mới\n', page.hkb.version])
    expect(saved).toEqual({ hkb: { version: ver('# Mục lục mới\n') } })
    expect(hkb.docs.get('knowledge/index.md')).toBe('# Mục lục mới\n')
    expect(existsSync(join(ws, 'HKB/knowledge/index.md'))).toBe(false)

    // saved over a version HKB no longer holds: nothing overwritten
    const stale = await call('pages:write', ['HKB/knowledge/index.md', {}, '# cũ\n', page.hkb.version])
    expect(stale.body.error).toContain('HKB_CHANGED')
    expect(hkb.docs.get('knowledge/index.md')).toBe('# Mục lục mới\n')
    expect((await call('pages:write', ['HKB/knowledge/journal.md', {}, '# sửa\n', null])).body.error).toContain('chỉ đọc')

    // an HKB change reaches an open page as a live page-changed event
    const ctl = new AbortController()
    const r = await fetch(`${srv.url()}/events?client=B`, { headers: { 'X-Notidian-Key': KEY }, signal: ctl.signal })
    const reader = r.body!.getReader()
    let text = ''
    const pump = (async () => { try { for (;;) { const { value, done } = await reader.read(); if (done) break; text += new TextDecoder().decode(value) } } catch { /* aborted */ } })()
    hkb.put('knowledge/index.md', '# AI sửa\n')
    const end = Date.now() + 3000
    while (!text.includes('"live":true') && Date.now() < end) await new Promise((ok) => setTimeout(ok, 20))
    expect(text).toContain('"kind":"page-changed","path":"HKB/knowledge/index.md","live":true')
    expect((await ok('pages:read', ['HKB/knowledge/index.md'])).body).toBe('# AI sửa\n')
    // a save from one page reaches the other open pages (not the writer) as a live change
    const before = text.split('"live":true').length
    const v = (await ok('pages:read', ['HKB/knowledge/index.md'])).hkb.version
    const w = await fetch(`${srv.url()}/api/pages:write`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Notidian-Key': KEY, 'X-Notidian-Client': 'A' }, body: JSON.stringify({ args: ['HKB/knowledge/index.md', {}, '# từ máy A\n', v] }) })
    expect(w.status).toBe(200)
    const until2 = Date.now() + 3000
    while (text.split('"live":true').length === before && Date.now() < until2) await new Promise((ok) => setTimeout(ok, 20))
    expect(text.split('"live":true').length).toBe(before + 1)
    ctl.abort()
    await pump

    const tree = await ok('pages:list')
    const top = tree.find((n: { path: string }) => n.path === 'HKB')
    expect(top.children.map((n: { path: string }) => n.path)).toContain('HKB/knowledge')
  })
})
