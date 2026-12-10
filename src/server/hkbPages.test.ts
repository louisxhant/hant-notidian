import { describe, it, expect } from 'vitest'
import { mkdtempSync, mkdirSync, writeFileSync, existsSync, readFileSync, readdirSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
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

  it('refuses what HKB documents cannot do from Notes yet, and only on them', async () => {
    const { orig, calls } = disk()
    const h = hkbHandlers(orig, store({ 'knowledge/index.md': '# a\n' }))
    expect(() => h['pages:delete']('HKB/knowledge/index.md')).toThrow('làm trên HKB')
    expect(() => h['pages:rename']('HKB/knowledge/index.md', 'b')).toThrow('làm trên HKB')
    h['pages:delete']('Notes/a.md')
    h['pages:delete']('HKB/Tasks/task-1.md')
    expect(calls).toEqual(['pages:delete Notes/a.md', 'pages:delete HKB/Tasks/task-1.md'])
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

  it('lists HKB documents in the page tree', async () => {
    const h = hkbHandlers(disk().orig, store({ 'knowledge/index.md': '# a\n' }))
    const tree = (await h['pages:list']()) as PageNode[]
    expect(tree.find((n) => n.path === 'HKB')!.children!.map((n) => n.path)).toEqual(['HKB/knowledge', 'HKB/Tasks'])
  })
})

describe('moveOldCopies', () => {
  it('moves the old document copies out of the workspace and keeps the Tasks database', async () => {
    const ws = mkdtempSync(join(tmpdir(), 'hkbmv-'))
    const data = mkdtempSync(join(tmpdir(), 'hkbdata-'))
    mkdirSync(join(ws, 'HKB/knowledge'), { recursive: true })
    mkdirSync(join(ws, 'HKB/Tasks'), { recursive: true })
    mkdirSync(join(ws, 'HKB/Xung đột'), { recursive: true })
    writeFileSync(join(ws, 'HKB/knowledge/journal-NOTIDIAN.md'), '# bản sửa\n')
    writeFileSync(join(ws, 'HKB/AGENTS.md'), '# a\n')
    writeFileSync(join(ws, 'HKB/Tasks/task-1.md'), '---\n---\n')
    const to = await moveOldCopies(ws, data, new Date('2026-12-10T08:09:10Z'))
    expect(to).toBe(join(data, 'hkb-old-20261210T080910'))
    expect(readFileSync(join(to!, 'knowledge/journal-NOTIDIAN.md'), 'utf8')).toBe('# bản sửa\n')
    expect(readdirSync(join(ws, 'HKB')).sort()).toEqual(['Tasks', 'Xung đột'])
    expect(existsSync(join(ws, 'HKB/Tasks/task-1.md'))).toBe(true)
    expect(await moveOldCopies(ws, data)).toBeNull() // nothing left: nothing done
  })
})
