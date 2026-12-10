import { describe, it, expect, afterEach } from 'vitest'
import { createHash } from 'crypto'
import { createDocs, docPath, slugName, HKB_CHANGED, type DocsApi, type Change, type HkbDocs } from './hkbDocs'
import { Refused } from './hkb'

const ver = (s: string) => createHash('sha256').update(s).digest('hex').slice(0, 12)
const tick = () => new Promise((ok) => setTimeout(ok, 5))
async function until(ok: () => boolean, ms = 2000) {
  const end = Date.now() + ms
  while (!ok()) {
    if (Date.now() > end) throw new Error('timed out')
    await tick()
  }
}

/** HKB with a change feed, as kb_notes_api.py answers it (louisxhant/hant-copy#102). */
function fakeHkb() {
  const docs = new Map<string, string>([['knowledge/index.md', '# Mục lục\n'], ['knowledge/journal.md', '# Nhật ký\n']])
  const log: Change[] = []
  let epoch = 'a'
  let fail = 0
  const waiting: (() => void)[] = []
  const wake = () => waiting.splice(0).forEach((f) => f())
  const put = (path: string, body: string | null) => {
    if (body === null) docs.delete(path)
    else docs.set(path, body)
    log.push({ path, version: body === null ? null : ver(body) })
    wake()
  }
  const cursor = () => `${epoch}${log.length}`
  const api: DocsApi = {
    async index() {
      if (fail > 0) { fail--; throw new Error('mạng lỗi') }
      return {
        docs: [...docs].map(([path, body]) => ({ path, version: ver(body) })),
        tasks: [], types: [], statuses: [], priorities: [],
        readonly: ['knowledge/journal.md']
      }
    },
    async fetch(paths) {
      return { docs: paths.filter((p) => docs.has(p)).map((path) => ({ path, body: docs.get(path)!, version: ver(docs.get(path)!) })), tasks: [] }
    },
    async saveDoc(path, body, expected) {
      if (path === 'knowledge/journal.md') throw new Refused(403, 'journal')
      const cur = docs.get(path)
      if (cur !== undefined && ver(cur) !== expected) return { conflict: true, version: ver(cur) }
      if (cur === undefined && expected !== null) return { conflict: true, version: undefined }
      put(path, body)
      return { version: ver(body) }
    },
    async changes(after, waitS) {
      const bad = () => after === null || !after.startsWith(epoch) || Number(after.slice(epoch.length)) > log.length
      if (bad()) return { cursor: cursor(), reset: after !== null }
      const from = Number(after!.slice(epoch.length))
      if (from === log.length && waitS > 0) await new Promise<void>((ok) => { waiting.push(ok); setTimeout(ok, 50) })
      if (bad()) return { cursor: cursor(), reset: true }
      return { cursor: cursor(), docs: log.slice(from) }
    }
  }
  return { api, docs, put, restore: () => { epoch = 'b'; wake() }, failNext: (n: number) => { fail = n } }
}

let store: HkbDocs | undefined
afterEach(() => store?.stop())

describe('HKB documents read in place', () => {
  it('reads every document once, with its version and whether HKB lets Notes write it', async () => {
    const h = fakeHkb()
    store = createDocs(h.api, { log: () => {} })
    store.start()
    await store.ready()
    expect(store.list()).toEqual(['knowledge/index.md', 'knowledge/journal.md'])
    expect(store.get('knowledge/index.md')).toEqual({ body: '# Mục lục\n', version: ver('# Mục lục\n'), readonly: false })
    expect(store.get('knowledge/journal.md')?.readonly).toBe(true)
  })

  it('follows HKB changes, new documents and deletions, and says which page changed', async () => {
    const h = fakeHkb()
    const seen: string[] = []
    store = createDocs(h.api, { log: () => {}, onChange: (p) => seen.push(p) })
    store.start()
    await store.ready()
    seen.length = 0
    h.put('knowledge/index.md', '# Mục lục v2\n')
    h.put('knowledge/new.md', '# Mới\n')
    await until(() => store!.get('knowledge/new.md') !== undefined && store!.get('knowledge/index.md')?.body === '# Mục lục v2\n')
    h.put('knowledge/new.md', null)
    await until(() => store!.get('knowledge/new.md') === undefined)
    expect(seen).toEqual(['knowledge/index.md', 'knowledge/new.md', 'knowledge/new.md'])
  })

  it('reads everything again when HKB says the cursor no longer holds (a restored database)', async () => {
    const h = fakeHkb()
    store = createDocs(h.api, { log: () => {} })
    store.start()
    await store.ready()
    h.docs.delete('knowledge/index.md') // gone without a feed entry, as after a restore
    h.docs.set('knowledge/other.md', '# Khác\n')
    h.restore()
    await until(() => store!.get('knowledge/other.md') !== undefined)
    expect(store.list()).toEqual(['knowledge/journal.md', 'knowledge/other.md'])
  })

  it('opens without documents when HKB cannot be reached, and catches up once it can', async () => {
    const h = fakeHkb()
    h.failNext(1)
    store = createDocs(h.api, { log: () => {}, retryMs: 10 })
    store.start()
    await store.ready()
    await until(() => store!.list().length === 2)
  })

  it('saves over the version the page was opened at and keeps the new version', async () => {
    const h = fakeHkb()
    store = createDocs(h.api, { log: () => {} })
    store.start()
    await store.ready()
    const v = await store.save('knowledge/index.md', '# Sửa\n', ver('# Mục lục\n'))
    expect(v).toBe(ver('# Sửa\n'))
    expect(h.docs.get('knowledge/index.md')).toBe('# Sửa\n')
    expect(store.get('knowledge/index.md')?.version).toBe(v)
  })

  it('overwrites nothing when HKB changed the document since the page was opened', async () => {
    const h = fakeHkb()
    store = createDocs(h.api, { log: () => {} })
    store.start()
    await store.ready()
    const opened = store.get('knowledge/index.md')!.version
    h.docs.set('knowledge/index.md', '# AI sửa\n')
    await expect(store.save('knowledge/index.md', '# Đại ca sửa\n', opened)).rejects.toThrow(HKB_CHANGED)
    expect(h.docs.get('knowledge/index.md')).toBe('# AI sửa\n')
  })

  it('never sends a save of the journal, and refuses to create over an existing document', async () => {
    const h = fakeHkb()
    store = createDocs(h.api, { log: () => {} })
    store.start()
    await store.ready()
    await expect(store.save('knowledge/journal.md', '# sửa tay\n', null)).rejects.toThrow('chỉ đọc')
    await expect(store.create('knowledge/index.md', '# x\n')).rejects.toThrow('Đã có')
    expect(await store.create('knowledge/new.md', '# Mới\n')).toBe(ver('# Mới\n'))
    expect(store.get('knowledge/new.md')?.body).toBe('# Mới\n')
  })
})

describe('HKB documents: saves and the feed at the same time', () => {
  it('needs the version the page was read at, and shows what HKB holds after it refused a save', async () => {
    const h = fakeHkb()
    const seen: string[] = []
    store = createDocs(h.api, { log: () => {}, onChange: (p) => seen.push(p) })
    store.start()
    await store.ready()
    await expect(store.save('knowledge/index.md', '# x\n', null)).rejects.toThrow(HKB_CHANGED)
    expect(h.docs.get('knowledge/index.md')).toBe('# Mục lục\n')
    const opened = store.get('knowledge/index.md')!.version
    h.docs.set('knowledge/index.md', '# AI sửa\n') // no feed entry yet
    await expect(store.save('knowledge/index.md', '# Đại ca sửa\n', opened)).rejects.toThrow(HKB_CHANGED)
    expect(store.get('knowledge/index.md')?.body).toBe('# AI sửa\n')
    expect(seen).toContain('knowledge/index.md')
  })

  it('never lets a fetch that raced a save put an older version back, nor tells the page its own save', async () => {
    const h = fakeHkb()
    const seen: string[] = []
    let gate: (() => void) | null = null
    const api: DocsApi = {
      ...h.api,
      // the feed's fetch answers with what HKB held before the save, after the save landed
      async fetch(paths, ids) {
        const r = await h.api.fetch(paths, ids)
        if (gate === null && paths.includes('knowledge/index.md') && store?.get('knowledge/index.md')) await new Promise<void>((ok) => { gate = ok })
        return r
      }
    }
    store = createDocs(api, { log: () => {}, onChange: (p) => seen.push(p) })
    store.start()
    await store.ready()
    h.put('knowledge/index.md', '# HKB v2\n') // reported by the feed; its fetch waits
    await until(() => gate !== null)
    seen.length = 0
    const v3 = await store.save('knowledge/index.md', '# Notes v3\n', ver('# HKB v2\n'))
    gate!()
    await tick(); await tick()
    expect(store.get('knowledge/index.md')).toMatchObject({ body: '# Notes v3\n', version: v3 })
    await new Promise((ok) => setTimeout(ok, 120)) // the next polls report the save itself
    expect(store.get('knowledge/index.md')?.version).toBe(v3)
    expect(seen).toEqual([])
  })

  it('shows a change HKB took right after a save of this server, though the feed reported it during the save', async () => {
    const h = fakeHkb()
    const seen: string[] = []
    const api: DocsApi = {
      ...h.api,
      async saveDoc(path, body, expected) {
        const r = await h.api.saveDoc(path, body, expected)
        h.put(path, '# MCP ghi ngay sau\n') // another writer, right after
        await new Promise((ok) => setTimeout(ok, 120)) // the feed reports it and fetches while this save is still out
        return r
      }
    }
    store = createDocs(api, { log: () => {}, onChange: (p) => seen.push(p) })
    store.start()
    await store.ready()
    await store.save('knowledge/index.md', '# Notes\n', ver('# Mục lục\n'))
    await until(() => store!.get('knowledge/index.md')?.body === '# MCP ghi ngay sau\n')
    expect(store.get('knowledge/index.md')?.version).toBe(ver('# MCP ghi ngay sau\n'))
    expect(seen).toContain('knowledge/index.md')
  })

  it('drops a document HKB deleted while a save of it was on its way', async () => {
    const h = fakeHkb()
    const api: DocsApi = {
      ...h.api,
      async saveDoc(path, body, expected) {
        const r = await h.api.saveDoc(path, body, expected)
        h.put(path, null) // deleted in HKB right after
        await new Promise((ok) => setTimeout(ok, 120)) // the feed reports it while this save is still out
        return r
      }
    }
    store = createDocs(api, { log: () => {} })
    store.start()
    await store.ready()
    await store.save('knowledge/index.md', '# Notes\n', ver('# Mục lục\n'))
    await until(() => store!.get('knowledge/index.md') === undefined)
  })

  it('reads a document again until HKB answers, when the read after a save failed', async () => {
    const h = fakeHkb()
    let failing = 0
    const api: DocsApi = {
      ...h.api,
      async fetch(paths, ids) { if (failing > 0 && paths.length === 1) { failing--; throw new Error('502') } return h.api.fetch(paths, ids) },
      async saveDoc(path, body, expected) {
        const r = await h.api.saveDoc(path, body, expected)
        h.put(path, '# MCP ghi ngay sau\n')
        await new Promise((ok) => setTimeout(ok, 120))
        failing = 2 // the reads after the save fail twice
        return r
      }
    }
    store = createDocs(api, { log: () => {}, retryMs: 10 })
    store.start()
    await store.ready()
    await store.save('knowledge/index.md', '# Notes\n', ver('# Mục lục\n'))
    await until(() => store!.get('knowledge/index.md')?.body === '# MCP ghi ngay sau\n')
  })

  it('marks a document read-only only when HKB says so, not on a wrong key', async () => {
    const h = fakeHkb()
    let err: Refused = new Refused(403, 'Forbidden')
    store = createDocs({ ...h.api, saveDoc: async () => { throw err } }, { log: () => {} })
    store.start()
    await store.ready()
    const v = store.get('knowledge/index.md')!.version
    await expect(store.save('knowledge/index.md', '# x\n', v)).rejects.toThrow('Forbidden')
    expect(store.get('knowledge/index.md')?.readonly).toBe(false)
    err = new Refused(403, 'HKB trả 403', false) // a firewall's page
    await expect(store.save('knowledge/index.md', '# x\n', v)).rejects.toThrow()
    expect(store.get('knowledge/index.md')?.readonly).toBe(false)
    err = new Refused(403, 'chỉ ghi bằng log_session')
    await expect(store.save('knowledge/index.md', '# x\n', v)).rejects.toThrow('chỉ đọc')
    expect(store.get('knowledge/index.md')?.readonly).toBe(true)
  })

  it('stops retrying a failed read after stop(), and reads nothing extra once a read after a save succeeded', async () => {
    const h = fakeHkb()
    let failing = 0
    let reads = 0
    let late = true
    const api: DocsApi = {
      ...h.api,
      async fetch(paths, ids) { if (paths.length === 1) { reads++; if (failing > 0) { failing--; throw new Error('502') } } return h.api.fetch(paths, ids) },
      async saveDoc(path, body, expected) {
        const r = await h.api.saveDoc(path, body, expected)
        if (late) { h.put(path, '# MCP ghi ngay sau\n'); await new Promise((ok) => setTimeout(ok, 120)) }
        return r
      }
    }
    store = createDocs(api, { log: () => {}, retryMs: 20 })
    store.start()
    await store.ready()
    // a read after a save succeeds: the next save (with no news meanwhile) reads nothing again
    await store.save('knowledge/index.md', '# Notes\n', ver('# Mục lục\n'))
    await until(() => store!.get('knowledge/index.md')?.body === '# MCP ghi ngay sau\n')
    late = false
    // a save with no news meanwhile reads as many times as the next one: nothing left over from the read before
    const count = async (body: string, base: string) => { reads = 0; await store!.save('knowledge/index.md', body, base); await new Promise((ok) => setTimeout(ok, 150)); return reads }
    const first = await count('# Notes 2\n', ver('# MCP ghi ngay sau\n'))
    expect(await count('# Notes 2b\n', ver('# Notes 2\n'))).toBe(first)
    // a read failing for good: after stop() nothing is fetched again
    late = true
    failing = 1000
    reads = 0
    await store.save('knowledge/index.md', '# Notes 3\n', ver('# Notes 2b\n'))
    await until(() => reads >= 2)
    store.stop()
    await new Promise((ok) => setTimeout(ok, 60))
    const after = reads
    await new Promise((ok) => setTimeout(ok, 200))
    expect(reads).toBe(after)
  })

  it('leaves one retry chain when two reads after saves fail together, and reads it again after a restart', async () => {
    const h = fakeHkb()
    let release!: () => void
    let gate: Promise<void> | null = new Promise<void>((ok) => { release = ok })
    let reads = 0
    let failing = true
    const api: DocsApi = {
      ...h.api,
      async fetch(paths, ids) {
        // the re-reads (refresh), not the feed's own fetches
        if (paths.length === 1 && /\bat refresh \(/.test(new Error().stack ?? '')) {
          reads++
          if (gate) await gate
          if (failing) throw new Error('502')
        }
        return h.api.fetch(paths, ids)
      },
      async saveDoc(path, body, expected) {
        const r = await h.api.saveDoc(path, body, expected)
        h.put(path, `# MCP sau ${body}`) // news during each save
        await new Promise((ok) => setTimeout(ok, 120))
        return r
      }
    }
    store = createDocs(api, { log: () => {}, retryMs: 40 })
    store.start()
    await store.ready()
    await store.save('knowledge/index.md', '# A\n', ver('# Mục lục\n')) // its re-read waits at the gate
    await store.save('knowledge/index.md', '# B\n', ver('# MCP sau # A\n')) // a second re-read waits too
    await until(() => reads === 2)
    gate = null
    release() // both fail together
    await new Promise((ok) => setTimeout(ok, 20))
    reads = 0
    await new Promise((ok) => setTimeout(ok, 330)) // one chain: retries at ~40, 120, 280 ms
    expect(reads).toBeLessThanOrEqual(3)
    expect(reads).toBeGreaterThanOrEqual(2)
    store.stop()
    await new Promise((ok) => setTimeout(ok, 200))
    reads = 0
    await new Promise((ok) => setTimeout(ok, 200))
    expect(reads).toBe(0) // nothing after stop()
    failing = false
    store.start() // the read left over is done at the restart
    await until(() => store!.get('knowledge/index.md')?.body === '# MCP sau # B\n')
  })

  it('keeps one loop when started again after a stop', async () => {
    const h = fakeHkb()
    let polls = 0
    store = createDocs({ ...h.api, changes: (a, w) => { polls++; return h.api.changes(a, w) } }, { log: () => {} })
    store.start()
    await store.ready()
    store.stop()
    store.start()
    polls = 0
    await new Promise((ok) => setTimeout(ok, 220))
    expect(polls).toBeLessThanOrEqual(6) // one loop polls about every 50 ms here; two would double it
  })
})

describe('docPath and slugName', () => {
  it('names HKB documents only for pages under HKB/, not the Tasks database or old conflicts', () => {
    expect(docPath('HKB/knowledge/index.md')).toBe('knowledge/index.md')
    expect(docPath('HKB/AGENTS.md')).toBe('AGENTS.md')
    expect(docPath('HKB/Tasks/task-1.md')).toBeNull()
    expect(docPath('HKB/Xung đột/a.md')).toBeNull()
    expect(docPath('Notes/a.md')).toBeNull()
    expect(docPath('HKB/knowledge')).toBeNull()
  })

  it('turns a typed title into a name HKB accepts', () => {
    expect(slugName('Ghi chú Đà Nẵng')).toBe('ghi-chu-da-nang')
    expect(slugName('---')).toBe('trang-moi')
    expect(slugName('Plan.md')).toBe('plan')
    expect(slugName('a..b')).toBe('a.b')
  })
})
