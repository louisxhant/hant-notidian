import { describe, it, expect, beforeEach } from 'vitest'
import { mkdtempSync, readFileSync, writeFileSync, existsSync, readdirSync } from 'fs'
import { tmpdir } from 'os'
import { promises as fs } from 'fs'
import { createServer } from 'http'
import type { AddressInfo } from 'net'
import { join } from 'path'
import { createHash } from 'crypto'
import { createMirror, rowChanges, httpApi, Refused, type HkbApi, type HkbTask, type Index } from './hkb'
import { readDatabase, updateCell, addRow } from '../main/databases'
import matter from 'gray-matter'

const ver = (s: string) => createHash('sha256').update(s).digest('hex').slice(0, 12)

/** HKB in memory, with the same rules as kb_notes_api.py. */
function fakeHkb() {
  const docs = new Map<string, string>([['knowledge/index.md', '# Mục lục\n'], ['knowledge/journal.md', '# Nhật ký\n']])
  const tasks = new Map<number, HkbTask>()
  const calls: { kind: string; arg: unknown }[] = []
  let next = 1
  const add = (t: Partial<HkbTask>) => {
    const id = next++
    tasks.set(id, { id, key: `hkb:${id}`, title: 't', type: 'other', status: 'todo', priority: 'normal', project: '', due: null, next_action: '', summary: '', source_url: '', categories: [], body: '', version: 1, ...t })
    return id
  }
  const api: HkbApi = {
    async index(): Promise<Index> {
      return {
        docs: [...docs].map(([path, body]) => ({ path, version: ver(body) })),
        tasks: [...tasks.values()].map((t) => ({ id: t.id, version: t.version })),
        types: [{ slug: 'other', label: 'Khác' }, { slug: 'dev', label: 'Dev' }],
        statuses: ['todo', 'doing', 'waiting', 'done', 'cancelled'],
        priorities: ['low', 'normal', 'high', 'urgent'],
        readonly: ['knowledge/journal.md']
      }
    },
    async fetch(paths, ids) {
      return {
        docs: paths.filter((p) => docs.has(p)).map((path) => ({ path, body: docs.get(path)!, version: ver(docs.get(path)!) })),
        tasks: ids.filter((i) => tasks.has(i)).map((i) => ({ ...tasks.get(i)! }))
      }
    },
    async saveDoc(path, body, expected) {
      calls.push({ kind: 'doc', arg: { path, body, expected } })
      if (path === 'knowledge/journal.md') throw new Refused(403, 'journal')
      const cur = docs.get(path)
      if (cur !== undefined && ver(cur) !== expected) return { conflict: true, version: ver(cur) }
      docs.set(path, body)
      return { version: ver(body) }
    },
    async saveTask(id, changes, expected) {
      calls.push({ kind: 'task', arg: { id, changes, expected } })
      if (id === null) { const nid = add({ title: String(changes['title'] ?? 'Không tên'), ...(changes as Partial<HkbTask>), version: 1 }); return { task: { ...tasks.get(nid)! } } }
      const t = tasks.get(id)!
      if (expected !== null && expected !== t.version) return { conflict: true, version: t.version }
      Object.assign(t, changes, { version: t.version + 1 })
      return { task: { ...t } }
    }
  }
  return { api, docs, tasks, calls, add }
}

let ws: string
let stateFile: string
beforeEach(() => {
  ws = mkdtempSync(join(tmpdir(), 'hkbws-'))
  stateFile = join(mkdtempSync(join(tmpdir(), 'hkbst-')), 'state.json')
})
const read = (rel: string) => readFileSync(join(ws, rel), 'utf8')

describe('HKB mirror', () => {
  it('writes HKB documents as pages and tasks as a database Notidian can read', async () => {
    const h = fakeHkb()
    h.add({ title: 'Viết docs', status: 'doing', due: '2026-12-20', categories: ['web'], body: 'Chi tiết\n' })
    const m = createMirror(ws, stateFile, h.api, { log: () => {} })
    const r = await m.sync()
    expect(r.pulled).toBe(3)
    expect(read('HKB/knowledge/index.md')).toBe('# Mục lục\n')
    const db = await readDatabase(ws, 'HKB/Tasks')
    expect(db.schema.name).toBe('Tasks')
    expect(db.rows).toHaveLength(1)
    expect(db.rows[0].values['title']).toBe('Viết docs')
    expect(db.rows[0].values['hkb_id']).toBe(1)
    // a second round with nothing changed does nothing
    expect(await m.sync()).toEqual({ pulled: 0, pushed: 0, conflicts: 0 })
  })

  it('sends a page edit back with the version it was based on', async () => {
    const h = fakeHkb()
    const m = createMirror(ws, stateFile, h.api, { log: () => {} })
    await m.sync()
    writeFileSync(join(ws, 'HKB/knowledge/index.md'), '---\nicon: 📚\n---\n# Mục lục mới\n')
    const r = await m.sync()
    expect(r.pushed).toBe(1)
    expect(h.docs.get('knowledge/index.md')).toBe('# Mục lục mới\n') // frontmatter stays local
    expect((h.calls[0].arg as { expected: string }).expected).toBe(ver('# Mục lục\n'))
  })

  it('keeps the Notidian edit as a conflict copy when HKB changed too, and pulls remote changes', async () => {
    const h = fakeHkb()
    const m = createMirror(ws, stateFile, h.api, { log: () => {} })
    await m.sync()
    h.docs.set('knowledge/index.md', '# Mục lục (AI sửa)\n')
    writeFileSync(join(ws, 'HKB/knowledge/index.md'), '# Mục lục (đại ca sửa)\n')
    const r = await m.sync()
    expect(r.conflicts).toBe(1)
    expect(read('HKB/knowledge/index.md')).toBe('# Mục lục (AI sửa)\n')
    expect(read('HKB/knowledge/index-NOTIDIAN.md')).toBe('# Mục lục (đại ca sửa)\n')
    // the copy is not turned into a new HKB document
    await m.sync()
    expect([...h.docs.keys()]).not.toContain('knowledge/index-NOTIDIAN.md')
    // an HKB change with no local edit just arrives
    h.docs.set('knowledge/index.md', '# v3\n')
    await m.sync()
    expect(read('HKB/knowledge/index.md')).toBe('# v3\n')
  })

  it('never writes the journal: the edit is kept as a copy and HKB text comes back', async () => {
    const h = fakeHkb()
    const m = createMirror(ws, stateFile, h.api, { log: () => {} })
    await m.sync()
    writeFileSync(join(ws, 'HKB/knowledge/journal.md'), '# sửa tay\n')
    await m.sync()
    expect(h.calls.filter((c) => c.kind === 'doc')).toHaveLength(0)
    expect(read('HKB/knowledge/journal.md')).toBe('# Nhật ký\n')
    expect(read('HKB/knowledge/journal-NOTIDIAN.md')).toBe('# sửa tay\n')
  })

  it('creates an HKB document for a new page under HKB/', async () => {
    const h = fakeHkb()
    const m = createMirror(ws, stateFile, h.api, { log: () => {} })
    await m.sync()
    writeFileSync(join(ws, 'HKB/knowledge/new-note.md'), '# Ghi chú mới\n')
    await m.sync()
    expect(h.docs.get('knowledge/new-note.md')).toBe('# Ghi chú mới\n')
    expect(read('HKB/knowledge/new-note.md')).toBe('# Ghi chú mới\n') // not removed as "gone from HKB"
    await m.sync()
    expect(read('HKB/knowledge/new-note.md')).toBe('# Ghi chú mới\n')
  })

  it('sends only the cells changed in Notidian, so HKB changes to other fields stay', async () => {
    const h = fakeHkb()
    const id = h.add({ title: 'Việc A', next_action: 'gọi khách' })
    const m = createMirror(ws, stateFile, h.api, { log: () => {} })
    await m.sync()
    h.tasks.get(id)!.next_action = 'AI đổi việc tiếp'
    h.tasks.get(id)!.version = 2
    await updateCell(ws, 'HKB/Tasks', `task-${id}`, 'status', 'doing')
    await m.sync()
    const call = h.calls.find((c) => c.kind === 'task')!.arg as { changes: Record<string, unknown>; expected: number | null }
    expect(call.changes).toEqual({ status: 'doing' })
    expect(call.expected).toBeNull()
    expect(h.tasks.get(id)!.next_action).toBe('AI đổi việc tiếp')
    expect((await readDatabase(ws, 'HKB/Tasks')).rows[0].values['next_action']).toBe('AI đổi việc tiếp')
  })

  it('turns a new row into an HKB task and ties the row to it', async () => {
    const h = fakeHkb()
    const m = createMirror(ws, stateFile, h.api, { log: () => {} })
    await m.sync()
    await addRow(ws, 'HKB/Tasks', undefined, { title: 'Việc mới từ Notidian', priority: 'high' })
    await m.sync()
    expect([...h.tasks.values()].map((t) => [t.title, t.priority])).toEqual([['Việc mới từ Notidian', 'high']])
    const rows = (await readDatabase(ws, 'HKB/Tasks')).rows
    expect(rows).toHaveLength(1)
    expect(rows[0].values['hkb_id']).toBe(1)
    await m.sync()
    expect(h.tasks.size).toBe(1) // not created twice
  })

  it('keeps a task body edited on both sides in HKB/Xung đột and HKB body in the row', async () => {
    const h = fakeHkb()
    const id = h.add({ title: 'B', body: 'gốc\n' })
    const m = createMirror(ws, stateFile, h.api, { log: () => {} })
    await m.sync()
    Object.assign(h.tasks.get(id)!, { body: 'AI viết\n', version: 2 })
    const file = join(ws, `HKB/Tasks/task-${id}.md`)
    writeFileSync(file, readFileSync(file, 'utf8').replace('gốc', 'đại ca viết'))
    const r = await m.sync()
    expect(r.conflicts).toBe(1)
    const saved = readdirSync(join(ws, 'HKB/Xung đột'))
    expect(saved).toHaveLength(1)
    expect(readFileSync(join(ws, 'HKB/Xung đột', saved[0]), 'utf8')).toContain('đại ca viết')
    expect(readFileSync(file, 'utf8')).toContain('AI viết')
  })

  it('drops rows of tasks that left HKB unless edited here', async () => {
    const h = fakeHkb()
    const id = h.add({ title: 'Sắp ẩn' })
    const m = createMirror(ws, stateFile, h.api, { log: () => {} })
    await m.sync()
    h.tasks.delete(id)
    await m.sync()
    expect(existsSync(join(ws, `HKB/Tasks/task-${id}.md`))).toBe(false)
  })
})

describe('HKB mirror keeps what belongs to Notidian', () => {
  it('keeps the page id of comments, icons and added columns on rows HKB rewrites', async () => {
    const h = fakeHkb()
    const id = h.add({ title: 'Có bình luận' })
    const m = createMirror(ws, stateFile, h.api, { log: () => {} })
    await m.sync()
    const file = join(ws, `HKB/Tasks/task-${id}.md`)
    writeFileSync(file, readFileSync(file, 'utf8').replace('hkb_id: 1', 'hkb_id: 1\nid: page-abc\nicon: 🔥\nghi_chu: riêng'))
    await m.sync() // a local change with no HKB field changed: nothing sent
    expect(h.calls.filter((c) => c.kind === 'task')).toHaveLength(0)
    Object.assign(h.tasks.get(id)!, { title: 'Đổi từ HKB', version: 2 })
    await m.sync()
    const data = matter(readFileSync(file, 'utf8')).data
    expect(data).toMatchObject({ title: 'Đổi từ HKB', id: 'page-abc', icon: '🔥', ghi_chu: 'riêng', hkb_id: 1 })
  })

  it('keeps a page icon when HKB text arrives', async () => {
    const h = fakeHkb()
    const m = createMirror(ws, stateFile, h.api, { log: () => {} })
    await m.sync()
    writeFileSync(join(ws, 'HKB/knowledge/index.md'), '---\nicon: 📚\n---\n# Mục lục\n')
    await m.sync()
    h.docs.set('knowledge/index.md', '# Mục lục v2\n')
    await m.sync()
    const page = matter(read('HKB/knowledge/index.md'))
    expect(page.data).toEqual({ icon: '📚' })
    expect(page.content).toContain('# Mục lục v2')
    expect(h.docs.get('knowledge/index.md')).toBe('# Mục lục v2\n') // no echo back to HKB
  })

  it('does not overwrite a row edited while its change was being sent', async () => {
    const h = fakeHkb()
    const id = h.add({ title: 'A' })
    const file = join(ws, `HKB/Tasks/task-${id}.md`)
    const slow: HkbApi = {
      ...h.api,
      async saveTask(i, changes, expected) {
        const r = await h.api.saveTask(i, changes, expected)
        writeFileSync(file, readFileSync(file, 'utf8').replace('priority: normal', 'priority: urgent')) // typed meanwhile
        return r
      }
    }
    const m = createMirror(ws, stateFile, slow, { log: () => {} })
    await m.sync()
    await updateCell(ws, 'HKB/Tasks', `task-${id}`, 'status', 'doing')
    await m.sync()
    expect(readFileSync(file, 'utf8')).toContain('priority: urgent')
    await m.sync() // the later edit is sent next round, alone
    expect(h.tasks.get(id)!.priority).toBe('urgent')
    expect(h.tasks.get(id)!.status).toBe('doing')
    const last = h.calls.filter((c) => c.kind === 'task').pop()!.arg as { changes: Record<string, unknown> }
    expect(last.changes).toEqual({ priority: 'urgent' })
  })
  it('keeps an earlier conflict copy when the same page conflicts again', async () => {
    const h = fakeHkb()
    const m = createMirror(ws, stateFile, h.api, { log: () => {} })
    await m.sync()
    writeFileSync(join(ws, 'HKB/knowledge/journal.md'), '# lần 1\n')
    await m.sync()
    writeFileSync(join(ws, 'HKB/knowledge/journal.md'), '# lần 2\n')
    await m.sync()
    expect(read('HKB/knowledge/journal-NOTIDIAN.md')).toBe('# lần 1\n')
    expect(read('HKB/knowledge/journal-NOTIDIAN-2.md')).toBe('# lần 2\n')
    const { listConflicts } = await import('../main/conflicts')
    expect((await listConflicts(ws)).map((c) => c.copy).sort()).toEqual(['HKB/knowledge/journal-NOTIDIAN-2.md', 'HKB/knowledge/journal-NOTIDIAN.md'])
  })

  it('does not let the HKB # cell change which task a row is', async () => {
    const h = fakeHkb()
    const a = h.add({ title: 'A' })
    const b = h.add({ title: 'B' })
    const m = createMirror(ws, stateFile, h.api, { log: () => {} })
    await m.sync()
    await updateCell(ws, 'HKB/Tasks', `task-${a}`, 'hkb_id', '')
    await m.sync()
    expect(h.tasks.size).toBe(2) // no second task
    expect(matter(read(`HKB/Tasks/task-${a}.md`)).data['hkb_id']).toBe(a) // number put back
    await updateCell(ws, 'HKB/Tasks', `task-${a}`, 'hkb_id', b)
    await updateCell(ws, 'HKB/Tasks', `task-${a}`, 'status', 'doing')
    await m.sync()
    expect(h.tasks.get(a)!.status).toBe('doing')
    expect(h.tasks.get(b)!.status).toBe('todo')
    expect(matter(read(`HKB/Tasks/task-${a}.md`)).data['hkb_id']).toBe(a)
  })

  it('keeps HKB changes when a row is edited while they are fetched', async () => {
    const h = fakeHkb()
    const id = h.add({ title: 'A', body: 'cũ\n' })
    const file = join(ws, `HKB/Tasks/task-${id}.md`)
    let typing = false
    const slow: HkbApi = {
      ...h.api,
      async fetch(paths, ids) {
        const r = await h.api.fetch(paths, ids)
        if (typing && ids.length) writeFileSync(file, readFileSync(file, 'utf8').replace('status: todo', 'status: doing'))
        return r
      }
    }
    const m = createMirror(ws, stateFile, slow, { log: () => {} })
    await m.sync()
    Object.assign(h.tasks.get(id)!, { body: 'mới\n', priority: 'high', version: 2 }) // changed in HKB
    typing = true
    await m.sync()
    typing = false
    const row = matter(readFileSync(file, 'utf8'))
    expect(row.data['status']).toBe('doing')
    expect(row.data['priority']).toBe('high')
    expect(row.content.trim()).toBe('mới')
    await m.sync() // only the status edit goes back; HKB's body and priority stay
    const t = h.tasks.get(id)!
    expect(t).toMatchObject({ status: 'doing', priority: 'high', body: 'mới\n' })
    const last = h.calls.filter((c) => c.kind === 'task').pop()!.arg as { changes: Record<string, unknown> }
    expect(last.changes).toEqual({ status: 'doing' })
  })

  it('puts the HKB # number back without losing an edit made during the round', async () => {
    const h = fakeHkb()
    const c = h.add({ title: 'C' })
    const a = h.add({ title: 'A' })
    await createMirror(ws, stateFile, h.api, { log: () => {} }).sync()
    await updateCell(ws, 'HKB/Tasks', `task-${a}`, 'hkb_id', '')
    await updateCell(ws, 'HKB/Tasks', `task-${c}`, 'status', 'doing')
    let done = false
    const m = createMirror(ws, stateFile, {
      ...h.api,
      async saveTask(id, ch, e) {
        const r = await h.api.saveTask(id, ch, e)
        if (!done) { done = true; await updateCell(ws, 'HKB/Tasks', `task-${a}`, 'priority', 'urgent') } // typed meanwhile
        return r
      }
    }, { log: () => {} })
    await m.sync()
    await m.sync()
    const row = matter(read(`HKB/Tasks/task-${a}.md`)).data
    expect(row['priority']).toBe('urgent')
    expect(row['hkb_id']).toBe(a)
    expect(h.tasks.get(a)!.priority).toBe('urgent')
  })

  it('keeps a task body changed on both sides during a fetch as a conflict copy', async () => {
    const h = fakeHkb()
    const id = h.add({ title: 'A', body: 'cũ\n' })
    const file = join(ws, `HKB/Tasks/task-${id}.md`)
    let typing = false
    const slow: HkbApi = {
      ...h.api,
      async fetch(paths, ids) {
        const r = await h.api.fetch(paths, ids)
        if (typing && ids.length) writeFileSync(file, readFileSync(file, 'utf8').replace('cũ', 'cũ + sửa'))
        return r
      }
    }
    const m = createMirror(ws, stateFile, slow, { log: () => {} })
    await m.sync()
    Object.assign(h.tasks.get(id)!, { body: 'mới từ HKB\n', version: 2 })
    typing = true
    await m.sync()
    typing = false
    await m.sync()
    expect(h.tasks.get(id)!.body).toBe('mới từ HKB\n')
    expect(matter(readFileSync(file, 'utf8')).content.trim()).toBe('mới từ HKB')
    const copies = readdirSync(join(ws, 'HKB/Xung đột'))
    expect(copies).toHaveLength(1)
    expect(read(`HKB/Xung đột/${copies[0]}`)).toContain('cũ + sửa')
  })

  it('does not bring back a row renamed while its task was being created', async () => {
    const h = fakeHkb()
    await createMirror(ws, stateFile, h.api, { log: () => {} }).sync()
    const row = await addRow(ws, 'HKB/Tasks')
    const f = join(ws, `HKB/Tasks/${row.id}.md`)
    writeFileSync(f, readFileSync(f, 'utf8') + 'nội dung\n')
    let once = false
    const m = createMirror(ws, stateFile, {
      ...h.api,
      async saveTask(id, c, e) {
        const r = await h.api.saveTask(id, c, e)
        if (id === null && !once) { once = true; await updateCell(ws, 'HKB/Tasks', row.id, 'title', 'Tên mới', 'title') }
        return r
      }
    }, { log: () => {} })
    await m.sync()
    await m.sync()
    await m.sync()
    expect(h.tasks.size).toBe(1)
    expect(readdirSync(join(ws, 'HKB/Tasks')).filter((n) => n.endsWith('.md'))).toEqual(['Tên mới.md'])
    expect(matter(read('HKB/Tasks/Tên mới.md')).data['hkb_id']).toBe([...h.tasks.keys()][0])
    expect(h.tasks.get([...h.tasks.keys()][0])!.title).toBe('Tên mới')
  })

  it('keeps a body edit made during a fetch when HKB changed only a field', async () => {
    const h = fakeHkb()
    const id = h.add({ title: 'A', body: 'cũ' }) // no trailing newline: the row gets one
    const file = join(ws, `HKB/Tasks/task-${id}.md`)
    let typing = false
    const slow: HkbApi = {
      ...h.api,
      async fetch(paths, ids) {
        const r = await h.api.fetch(paths, ids)
        if (typing && ids.length) writeFileSync(file, readFileSync(file, 'utf8').replace('cũ', 'cũ + sửa'))
        return r
      }
    }
    const m = createMirror(ws, stateFile, slow, { log: () => {} })
    await m.sync()
    Object.assign(h.tasks.get(id)!, { priority: 'high', version: 2 })
    typing = true
    await m.sync()
    typing = false
    await m.sync()
    expect(existsSync(join(ws, 'HKB/Xung đột'))).toBe(false)
    expect(h.tasks.get(id)!.body.trim()).toBe('cũ + sửa')
    expect(h.tasks.get(id)!.priority).toBe('high')
  })

  it('never takes a row that was already there as a task whose row was deleted', async () => {
    const h = fakeHkb()
    const id = h.add({ title: 'A' })
    const file = join(ws, `HKB/Tasks/task-${id}.md`)
    const m0 = createMirror(ws, stateFile, h.api, { log: () => {} })
    await m0.sync()
    const blank = await addRow(ws, 'HKB/Tasks')
    Object.assign(h.tasks.get(id)!, { priority: 'high', version: 2 })
    let del = false
    const m = createMirror(ws, stateFile, {
      ...h.api,
      async fetch(p, ids) { const r = await h.api.fetch(p, ids); if (!del && ids.length) { del = true; await fs.rm(file) } return r }
    }, { log: () => {} })
    await m.sync()
    expect(matter(read(`HKB/Tasks/${blank.id}.md`)).data['hkb_id']).toBeFalsy()
    await updateCell(ws, 'HKB/Tasks', blank.id, 'title', 'Việc mới của em')
    await m0.sync()
    await m0.sync()
    expect(h.tasks.get(id)!.title).toBe('A')
    expect([...h.tasks.values()].map((t) => t.title).sort()).toEqual(['A', 'Việc mới của em'])
  })

  it('does not duplicate a row renamed and edited while its task was being created', async () => {
    const h = fakeHkb()
    await createMirror(ws, stateFile, h.api, { log: () => {} }).sync()
    const row = await addRow(ws, 'HKB/Tasks')
    const f = join(ws, `HKB/Tasks/${row.id}.md`)
    writeFileSync(f, readFileSync(f, 'utf8') + 'nội dung\n')
    let once = false
    const m = createMirror(ws, stateFile, {
      ...h.api,
      async saveTask(id, c, e) {
        const r = await h.api.saveTask(id, c, e)
        if (id === null && !once) {
          once = true
          await updateCell(ws, 'HKB/Tasks', row.id, 'title', 'Tên mới', 'title')
          const g = join(ws, 'HKB/Tasks/Tên mới.md')
          writeFileSync(g, readFileSync(g, 'utf8') + 'thêm\n')
        }
        return r
      }
    }, { log: () => {} })
    await m.sync()
    await m.sync()
    await m.sync()
    expect(h.tasks.size).toBe(1)
    expect(readdirSync(join(ws, 'HKB/Tasks')).filter((n) => n.endsWith('.md'))).toEqual(['Tên mới.md'])
    const t = [...h.tasks.values()][0]
    expect(t.title).toBe('Tên mới')
    expect(t.body).toContain('thêm')
  })

  it('does not take a row added while a task row was deleted as that task', async () => {
    const h = fakeHkb()
    const id = h.add({ title: 'A' })
    const file = join(ws, `HKB/Tasks/task-${id}.md`)
    const m0 = createMirror(ws, stateFile, h.api, { log: () => {} })
    await m0.sync()
    Object.assign(h.tasks.get(id)!, { priority: 'high', version: 2 })
    let added = ''
    const m = createMirror(ws, stateFile, {
      ...h.api,
      async fetch(p, ids) {
        const r = await h.api.fetch(p, ids)
        if (!added && ids.length) { await fs.rm(file); added = (await addRow(ws, 'HKB/Tasks')).id }
        return r
      }
    }, { log: () => {} })
    await m.sync()
    expect(matter(read(`HKB/Tasks/${added}.md`)).data['hkb_id']).toBeFalsy()
    await updateCell(ws, 'HKB/Tasks', added, 'title', 'Việc mới của em')
    await m0.sync()
    await m0.sync()
    expect(h.tasks.get(id)!.title).toBe('A')
    expect([...h.tasks.values()].map((t) => t.title).sort()).toEqual(['A', 'Việc mới của em'])
  })

  it('fails a call when HKB cuts the answer short, so the next round can retry', async () => {
    const srv = createServer((_req, res) => {
      res.writeHead(200, { 'Content-Type': 'application/json', 'Content-Length': '100' })
      res.write('{"docs":')
      setTimeout(() => res.socket?.destroy(), 20)
    })
    await new Promise<void>((ok) => srv.listen(0, '127.0.0.1', ok))
    try {
      const api = httpApi({ url: `http://127.0.0.1:${(srv.address() as AddressInfo).port}`, key: 'k' })
      await expect(api.index()).rejects.toThrow()
    } finally {
      srv.close()
    }
  })
})

describe('rowChanges', () => {
  it('compares dates read by gray-matter with the strings HKB sent', () => {
    expect(rowChanges({ due: new Date('2026-12-20T00:00:00Z'), title: 'a', categories: ['x'] }, { due: '2026-12-20', title: 'a', categories: ['x'] })).toEqual({})
    expect(rowChanges({ due: null, title: 'b', key: 'đổi' }, { due: '2026-12-20', title: 'a', key: 'k' })).toEqual({ due: '', title: 'b' })
  })
})
