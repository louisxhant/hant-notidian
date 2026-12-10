import { describe, it, expect } from 'vitest'
import { mkdtempSync, mkdirSync, writeFileSync, existsSync, readFileSync, readdirSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { createHash } from 'crypto'
import matter from 'gray-matter'
import { Refused, rowValues, type HkbTask } from './hkb'
import type { HkbDocs, HkbDoc } from './hkbDocs'
import { withDocs, searchDocs, hkbHandlers, moveOldCopies } from './hkbPages'
import type { PageNode } from '../main/workspace'

/** The store as hkbHandlers sees it, without HKB behind it. */
function store(init: Record<string, string>, readonly: string[] = []): HkbDocs & { saved: [string, string, string | null | undefined][] } {
  const m = new Map(Object.entries(init).map(([p, b]) => [p, { body: b, version: `v${b.length}` }]))
  const saved: [string, string, string | null | undefined][] = []
  return {
    saved,
    ready: async () => {},
    start() {},
    stop() {},
    list: () => [...m.keys()].sort(),
    get: (p): HkbDoc | undefined => (m.has(p) ? { ...m.get(p)!, readonly: readonly.includes(p) } : undefined),
    async save(p, body, base) { saved.push([p, body, base]); m.set(p, { body, version: `v${body.length}` }); return `v${body.length}` },
    async create(p, body) { m.set(p, { body, version: 'new' }); return 'new' }
  }
}

/** Workspace handlers that only say they were called. */
const disk = () => {
  const calls: string[] = []
  const h = (name: string, out: unknown = 'disk') => (...args: unknown[]) => { calls.push(`${name} ${String(args[0])}`); return out }
  const orig: Record<string, (...a: any[]) => unknown> = {
    'pages:list': h('pages:list', [{ name: 'Notes', path: 'Notes', isDir: true, children: [] }, { name: 'HKB', path: 'HKB', isDir: true, children: [{ name: 'Tasks', path: 'HKB/Tasks', isDir: true, children: [] }] }] as PageNode[]),
    'pages:read': h('pages:read'),
    'pages:write': h('pages:write'),
    'pages:create': h('pages:create', 'Notes/x.md'),
    'pages:delete': h('pages:delete'),
    'pages:rename': h('pages:rename'),
    'links:pages': h('links:pages', ['Notes/a.md']),
    'links:backlinks': h('links:backlinks', []),
    'search:query': h('search:query', [])
  }
  return { orig, calls }
}

describe('HKB documents as pages', () => {
  it('shows documents in the tree under HKB, beside the Tasks database', () => {
    const tree = withDocs<PageNode>([{ name: 'HKB', path: 'HKB', isDir: true, children: [{ name: 'Tasks', path: 'HKB/Tasks', isDir: true, children: [] }] }], ['knowledge/index.md', 'AGENTS.md', 'knowledge/a/b.md'])
    const hkb = tree[0]
    expect(hkb.children!.map((n) => n.path)).toEqual(['HKB/knowledge', 'HKB/Tasks', 'HKB/AGENTS.md'])
    const k = hkb.children![0]
    expect(k.children!.map((n) => n.path)).toEqual(['HKB/knowledge/a', 'HKB/knowledge/index.md'])
    expect(k.children![0].children![0]).toEqual({ name: 'b', path: 'HKB/knowledge/a/b.md', isDir: false, kind: 'page' })
  })

  it('fills only the open folders of the "Thư mục" tree', async () => {
    const paths = ['knowledge/index.md', 'AGENTS.md']
    expect(withDocs<PageNode>([], paths, [])).toEqual([{ name: 'HKB', path: 'HKB', isDir: true }])
    const one = withDocs<PageNode>([], paths, ['HKB'])[0]
    expect(one.children).toEqual([{ name: 'knowledge', path: 'HKB/knowledge', isDir: true }, { name: 'AGENTS', path: 'HKB/AGENTS.md', isDir: false, kind: 'page' }])
    const both = withDocs<PageNode>([], paths, ['HKB', 'HKB/knowledge'])[0]
    expect(both.children![0].children).toEqual([{ name: 'index', path: 'HKB/knowledge/index.md', isDir: false, kind: 'page' }])
    const h = hkbHandlers({ ...disk().orig, 'files:list': () => [] }, store({ 'knowledge/index.md': '# a\n' }))
    expect(await h['files:list'](['HKB'])).toEqual([{ name: 'HKB', path: 'HKB', isDir: true, children: [{ name: 'knowledge', path: 'HKB/knowledge', isDir: true }] }])
  })

  it('writes and moves nothing into the documents part of HKB/', async () => {
    const { orig, calls } = disk()
    orig['files:create'] = (rel: string) => { calls.push(`files:create ${rel}`) }
    orig['files:move'] = (rel: string) => { calls.push(`files:move ${rel}`) }
    const h = hkbHandlers(orig, store({ 'knowledge/index.md': '# a\n' }))
    expect(() => h['files:create']('HKB/knowledge/a.txt')).toThrow('làm trên HKB')
    expect(() => h['files:move']('Notes/a.md', 'HKB/knowledge')).toThrow('làm trên HKB')
    expect(() => h['files:move']('Notes/a.md', 'HKB')).toThrow('làm trên HKB')
    expect(() => h['files:move']('HKB/knowledge/index.md', 'Notes')).toThrow('làm trên HKB')
    expect(() => h['pages:delete']('HKB')).toThrow('làm trên HKB')
    h['files:create']('Notes/a.txt')
    h['files:move']('Notes/a.md', 'Lưu trữ')
    expect(calls).toEqual(['files:create Notes/a.txt', 'files:move Notes/a.md'])
  })

  it('reads and saves a document in HKB, with its version, and leaves other pages to the workspace', async () => {
    const d = store({ 'knowledge/index.md': '# Mục lục\n' }, [])
    const { orig, calls } = disk()
    const h = hkbHandlers(orig, d)
    expect(await h['pages:read']('HKB/knowledge/index.md')).toEqual({ path: 'HKB/knowledge/index.md', data: {}, body: '# Mục lục\n', hkb: { version: 'v10', readonly: false } })
    expect(await h['pages:write']('HKB/knowledge/index.md', { icon: '📚' }, '# Mới\n', 'v10')).toEqual({ hkb: { version: 'v6' } })
    expect(d.saved).toEqual([['knowledge/index.md', '# Mới\n', 'v10']])
    expect(await h['pages:read']('Notes/a.md')).toBe('disk')
    expect(await h['pages:read']('HKB/Tasks/task-1.md')).toBe('disk')
    expect(calls).toEqual(['pages:read Notes/a.md', 'pages:read HKB/Tasks/task-1.md'])
  })

  it('creates a new document with a name HKB accepts, never over an existing one', async () => {
    const d = store({ 'knowledge/ghi-chu.md': '# x\n' })
    const h = hkbHandlers(disk().orig, d)
    expect(await h['pages:create']('HKB/knowledge/Ghi chú.md')).toBe('HKB/knowledge/ghi-chu-2.md')
    expect(d.get('knowledge/ghi-chu-2.md')?.body).toBe('# Ghi chú\n')
    expect(await h['pages:create']('Notes/x.md')).toBe('Notes/x.md')
  })

  it('refuses what HKB pages cannot do from Notes yet, and only under HKB/', async () => {
    const { orig, calls } = disk()
    const h = hkbHandlers(orig, store({ 'knowledge/index.md': '# a\n' }))
    expect(() => h['pages:delete']('HKB/knowledge/index.md')).toThrow('làm trên HKB')
    expect(() => h['pages:rename']('HKB/knowledge/index.md', 'b')).toThrow('làm trên HKB')
    h['pages:delete']('Notes/a.md')
    // nothing under HKB/ is on disk any more (the tasks' own handlers answer first for theirs)
    expect(() => h['pages:delete']('HKB/Tasks/task-1.md')).toThrow('làm trên HKB')
    expect(calls).toEqual(['pages:delete Notes/a.md'])
  })

  it('finds documents in search, links and backlinks', async () => {
    const d = store({ 'knowledge/index.md': '# Mục lục\nXem [[decisions]] về Đà Nẵng\n', 'knowledge/decisions.md': '# Quyết định\n' })
    const h = hkbHandlers(disk().orig, d)
    expect(searchDocs(d, 'da nang').map((x) => [x.path, x.title, x.kind])).toEqual([['HKB/knowledge/index.md', 'Mục lục', 'page']])
    expect(searchDocs(d, 'mục khôngcó')).toEqual([])
    expect(await h['links:pages']()).toEqual(['Notes/a.md', 'HKB/knowledge/decisions.md', 'HKB/knowledge/index.md'])
    expect(await h['links:backlinks']('HKB/knowledge/decisions.md')).toEqual([{ path: 'HKB/knowledge/index.md', title: 'HKB/knowledge/index' }])
    expect((await h['search:query']('quyết định') as { path: string }[]).map((x) => x.path)).toEqual(['HKB/knowledge/decisions.md'])
  })

  it('refuses a new page name that climbs out of its folder, and export or folders inside HKB documents', async () => {
    const { orig, calls } = disk()
    orig['folders:create'] = (rel: string) => { calls.push(`folders:create ${rel}`) }
    orig['export:run'] = (scope: { rel?: string }) => { calls.push(`export:run ${scope.rel ?? ''}`) }
    const h = hkbHandlers(orig, store({}))
    await expect(h['pages:create']('HKB/knowledge/../x.md')).rejects.toThrow('không hợp lệ')
    await expect(h['pages:create']('HKB//x.md')).rejects.toThrow('không hợp lệ')
    expect(() => h['folders:create']('HKB/mới')).toThrow('làm trên HKB')
    expect(() => h['export:run']({ kind: 'page', rel: 'HKB/knowledge/index.md' }, 'html')).toThrow('làm trên HKB')
    expect(() => h['export:run']({ kind: 'folder', rel: 'HKB' }, 'html')).toThrow('làm trên HKB')
    expect(() => h['files:move']('HKB', 'Lưu trữ')).toThrow('làm trên HKB')
    h['folders:create']('Notes/mới')
    h['export:run']({ kind: 'workspace' }, 'html')
    expect(calls).toEqual(['folders:create Notes/mới', 'export:run '])
  })

  it('cuts the search snippet at the word found, also in decomposed (NFD) text', () => {
    const body = '# T\n' + 'Việt Nam '.normalize('NFD').repeat(80) + 'mục tiêu cuối'
    const [hit] = searchDocs(store({ 'a.md': body }), 'tieu')
    expect(hit.snippet.normalize('NFC')).toContain('mục tiêu cuối')
  })

  it('lists HKB documents in the page tree', async () => {
    const h = hkbHandlers(disk().orig, store({ 'knowledge/index.md': '# a\n' }))
    const tree = (await h['pages:list']()) as PageNode[]
    expect(tree.find((n) => n.path === 'HKB')!.children!.map((n) => n.path)).toEqual(['HKB/knowledge', 'HKB/Tasks'])
  })
})

describe('moveOldCopies', () => {
  const sha = (t: string) => createHash('sha256').update(t).digest('hex')
  const setup = () => {
    const ws = mkdtempSync(join(tmpdir(), 'hkbmv-'))
    const data = mkdtempSync(join(tmpdir(), 'hkbdata-'))
    mkdirSync(join(ws, 'HKB/knowledge'), { recursive: true })
    mkdirSync(join(ws, 'HKB/Tasks'), { recursive: true })
    writeFileSync(join(ws, 'HKB/Tasks/task-1.md'), '---\n---\n')
    return { ws, data }
  }
  /** HKB holding `docs` (path → [body, version]); saves over the right version succeed, the journal is refused. */
  const api = (docs: Record<string, [string, string]>, tasks: HkbTask[] = []) => {
    const saved: string[] = []
    return {
      saved,
      async index() { return { docs: [], tasks: tasks.map((t) => ({ id: t.id, version: t.version })), types: [{ slug: 'other', label: 'Khác' }], statuses: ['todo', 'done'], priorities: ['low', 'high'], readonly: [] } },
      async fetch(paths: string[], ids: number[] = []) {
        return { docs: paths.filter((p) => docs[p]).map((path) => ({ path, body: docs[path][0], version: docs[path][1] })), tasks: tasks.filter((t) => ids.includes(t.id)) }
      },
      async saveTask(id: number | null, changes: Record<string, unknown>) {
        saved.push(`task ${id}=${JSON.stringify(changes)}`)
        const t = tasks.find((x) => x.id === id)!
        Object.assign(t, changes, { version: t.version + 1 })
        return { task: { ...t } }
      },
      async saveDoc(path: string, body: string, expected: string | null) {
        if (path === 'knowledge/journal.md') throw new Refused(403, 'journal')
        if (docs[path]?.[1] !== expected) return { conflict: true }
        saved.push(`${path}=${body}`)
        return { version: 'v2' }
      }
    }
  }

  it('sends unsent edits, then moves the whole folder out: nothing stays in view', async () => {
    const { ws, data } = setup()
    const w = (p: string, t: string) => writeFileSync(join(ws, 'HKB', p), t)
    w('AGENTS.md', '# a\n') // as HKB sent it
    w('knowledge/index.md', '---\nicon: 📚\n---\n# Mục lục sửa\n') // edited, HKB unchanged: sent
    w('knowledge/decisions.md', '# đại ca sửa\n') // edited, HKB changed too: kept aside
    w('knowledge/journal.md', '# sửa tay\n') // refused by HKB: kept aside
    w('knowledge/journal-NOTIDIAN.md', '# bản sửa\n') // an old conflict copy: kept aside
    mkdirSync(join(ws, 'HKB/Xung đột'))
    w('Xung đột/knowledge - journal-NOTIDIAN-3.md', '# bản cũ\n') // kept by the earlier move: out of view too
    writeFileSync(join(data, 'hkb-state.json'), JSON.stringify({ docs: {
      'AGENTS.md': { version: 'a1', hash: sha('# a\n') },
      'knowledge/index.md': { version: 'i1', hash: sha('# Mục lục\n') },
      'knowledge/decisions.md': { version: 'd1', hash: sha('# cũ\n') },
      'knowledge/journal.md': { version: 'j1', hash: sha('# Nhật ký\n') }
    }, tasks: {} }))
    const h = api({ 'AGENTS.md': ['# a\n', 'a1'], 'knowledge/index.md': ['# Mục lục\n', 'i1'], 'knowledge/decisions.md': ['# AI sửa\n', 'd2'], 'knowledge/journal.md': ['# Nhật ký\n', 'j1'] })
    const r = await moveOldCopies(ws, data, h, new Date('2026-12-10T08:09:10Z'))
    expect(r!.to).toBe(join(data, 'hkb-old-20261210T080910'))
    expect(h.saved).toEqual(['knowledge/index.md=# Mục lục sửa\n'])
    expect(r!.pushed).toEqual(['knowledge/index.md'])
    expect(r!.kept.sort()).toEqual(['knowledge/decisions.md', 'knowledge/journal-NOTIDIAN.md', 'knowledge/journal.md'])
    expect(existsSync(join(ws, 'HKB'))).toBe(false)
    expect(readFileSync(join(r!.to, 'knowledge/decisions.md'), 'utf8')).toBe('# đại ca sửa\n') // everything kept aside
    expect(readFileSync(join(r!.to, 'Xung đột/knowledge - journal-NOTIDIAN-3.md'), 'utf8')).toBe('# bản cũ\n')
    expect(existsSync(join(r!.to, 'Tasks/task-1.md'))).toBe(true)
    expect(existsSync(join(r!.to, 'hkb-state.json'))).toBe(true)
    expect(existsSync(join(data, 'hkb-state.json'))).toBe(false)
    expect(existsSync(join(data, 'hkb-docs-state.json'))).toBe(false)
    expect(await moveOldCopies(ws, data, h)).toBeNull() // nothing left: nothing done
  })

  it('sends a task row edited here and not sent yet, through the old mirror\'s last round', async () => {
    const { ws, data } = setup()
    const task: HkbTask = { id: 7, key: 'k7', title: 'Gọi khách', type: 'other', status: 'todo', priority: 'low', project: '', due: null, next_action: '', summary: '', source_url: '', categories: [], body: 'thân\n', version: 3 }
    const values = rowValues(task)
    const text = matter.stringify('thân\n', values)
    writeFileSync(join(ws, 'HKB/Tasks/task-7.md'), matter.stringify('thân\n', { ...values, status: 'done' })) // edited here
    writeFileSync(join(data, 'hkb-state.json'), JSON.stringify({ docs: {}, tasks: { 7: { version: 3, hash: sha(text), file: 'HKB/Tasks/task-7.md', values, body: 'thân\n' } } }))
    const h = api({}, [task])
    const r = await moveOldCopies(ws, data, h)
    expect(h.saved).toEqual(['task 7={"status":"done"}'])
    expect(r!.tasks).toEqual({ pushed: 1, conflicts: 0 })
    expect(existsSync(join(ws, 'HKB'))).toBe(false)
  })

  it('keeps a task row HKB refuses aside, and moves nothing when HKB fails instead of refusing', async () => {
    const run = async (err: Refused) => {
      const { ws, data } = setup()
      const task: HkbTask = { id: 7, key: 'k7', title: 'Gọi', type: 'other', status: 'todo', priority: 'low', project: '', due: null, next_action: '', summary: '', source_url: '', categories: [], body: 'thân\n', version: 3 }
      const values = rowValues(task)
      writeFileSync(join(ws, 'HKB/Tasks/task-7.md'), matter.stringify('NỘI DUNG ĐẠI CA SỬA\n', { ...values, status: 'done' }))
      writeFileSync(join(data, 'hkb-state.json'), JSON.stringify({ docs: {}, tasks: { 7: { version: 3, hash: sha(matter.stringify('thân\n', values)), file: 'HKB/Tasks/task-7.md', values, body: 'thân\n' } } }))
      const h = { ...api({}, [task]), saveTask: async () => { throw err } }
      return { r: await moveOldCopies(ws, data, h), ws, data }
    }
    const refused = await run(new Refused(400, 'trạng thái sai'))
    expect(readFileSync(join(refused.r!.to, 'Tasks-truoc-vong-cuoi/task-7.md'), 'utf8')).toContain('NỘI DUNG ĐẠI CA SỬA')
    for (const err of [new Refused(500, 'database is locked'), new Refused(502, 'HKB trả 502', false), new Refused(403, 'Forbidden')]) {
      const failed = await run(err)
      expect(failed.r).toBeNull()
      expect(readFileSync(join(failed.ws, 'HKB/Tasks/task-7.md'), 'utf8')).toContain('NỘI DUNG ĐẠI CA SỬA')
      // the rows are still in the workspace as they were: no copy is left behind for each failed start
      expect(readdirSync(failed.data).filter((n) => n.startsWith('hkb-old-'))).toEqual([])
    }
  })

  it('leaves no part copy when the task rows cannot be copied aside', async () => {
    const { ws, data } = setup()
    writeFileSync(join(data, 'hkb-old-20261210T080910'), 'a file where the folder should go') // the copy fails
    const r = await moveOldCopies(ws, data, api({}), new Date('2026-12-10T08:09:10Z'))
    expect(r).toBeNull()
    expect(existsSync(join(ws, 'HKB/Tasks/task-1.md'))).toBe(true)
  })

  it('moves nothing when the last task round cannot reach HKB', async () => {
    const { ws, data } = setup()
    const h = { ...api({}), index: async () => { throw new Error('mạng lỗi') } }
    expect(await moveOldCopies(ws, data, h)).toBeNull()
    expect(existsSync(join(ws, 'HKB/Tasks/task-1.md'))).toBe(true)
  })

  it('keeps aside copies HKB never took or refuses to read', async () => {
    const { ws, data } = setup()
    writeFileSync(join(ws, 'HKB/Ghi chú.md'), '# tên có dấu\n')
    writeFileSync(join(ws, 'HKB/knowledge/a.md'), '# a sửa\n')
    const asked: string[][] = []
    const h = { ...api({}), fetch: async (paths: string[]) => { asked.push(paths); throw new Refused(413, 'quá lớn') } }
    const r = await moveOldCopies(ws, data, h)
    expect(asked).toEqual([['knowledge/a.md']]) // a name HKB does not accept is not even asked
    expect(r!.kept.sort()).toEqual(['Ghi chú.md', 'knowledge/a.md'])
    expect(readFileSync(join(r!.to, 'Ghi chú.md'), 'utf8')).toBe('# tên có dấu\n')
    expect(existsSync(join(ws, 'HKB'))).toBe(false)
  })

  it('moves nothing when HKB answers with an error that is not a refusal (wrong key, down behind a proxy)', async () => {
    for (const [status, msg] of [[401, 'x'], [403, 'Forbidden'], [404, 'Not Found'], [429, 'x'], [502, 'x'], [503, 'x']] as const) {
      const { ws, data } = setup()
      writeFileSync(join(ws, 'HKB/knowledge/a.md'), '# a sửa\n')
      const h = { ...api({}), fetch: async () => { throw new Refused(status, msg) } }
      expect(await moveOldCopies(ws, data, h)).toBeNull()
      expect(existsSync(join(ws, 'HKB/knowledge/a.md'))).toBe(true)
    }
  })

  it('moves nothing when a save meets a wrong key, and keeps a copy HKB refused with a reason', async () => {
    const sha2 = (t: string) => createHash('sha256').update(t).digest('hex')
    const run = async (err: Refused) => {
      const { ws, data } = setup()
      writeFileSync(join(ws, 'HKB/knowledge/a.md'), '# a sửa\n')
      writeFileSync(join(data, 'hkb-state.json'), JSON.stringify({ docs: { 'knowledge/a.md': { version: 'a1', hash: sha2('# a\n') } }, tasks: {} }))
      const h = { ...api({ 'knowledge/a.md': ['# a\n', 'a1'] }), saveDoc: async () => { throw err } }
      return moveOldCopies(ws, data, h)
    }
    expect(await run(new Refused(403, 'Forbidden'))).toBeNull()
    expect((await run(new Refused(403, 'chỉ đọc')))!.kept).toEqual(['knowledge/a.md'])
    expect(await run(new Refused(403, 'HKB trả 403', false))).toBeNull() // a firewall's page, not HKB
    expect(await run(new Refused(404, 'HKB trả 404', false))).toBeNull()
  })

  it('moves nothing while HKB cannot be reached, and keeps the old record for the next start', async () => {
    const { ws, data } = setup()
    writeFileSync(join(ws, 'HKB/knowledge/index.md'), '# sửa\n')
    writeFileSync(join(data, 'hkb-state.json'), JSON.stringify({ docs: { 'knowledge/index.md': { version: 'i1', hash: sha('# cũ\n') } }, tasks: {} }))
    const down = { ...api({}), fetch: async () => { throw new Error('mạng lỗi') } }
    expect(await moveOldCopies(ws, data, down)).toBeNull()
    expect(existsSync(join(ws, 'HKB/knowledge/index.md'))).toBe(true)
    writeFileSync(join(data, 'hkb-state.json'), JSON.stringify({ docs: {}, tasks: {} })) // the mirror rewrote its state
    const h = api({ 'knowledge/index.md': ['# cũ\n', 'i1'] })
    const r = await moveOldCopies(ws, data, h)
    expect(r!.pushed).toEqual(['knowledge/index.md'])
  })
})
