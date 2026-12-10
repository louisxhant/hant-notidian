import { describe, it, expect } from 'vitest'
import { mkdtempSync, mkdirSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { allPages, backlinks } from '../main/attachments'
import { hkbHandlers } from './hkbPages'
import type { HkbDocs } from './hkbDocs'
import { Refused, type HkbTask, type Index } from './hkb'
import { createDocs, type DocsApi } from './hkbDocs'
import { bodyVersion, createTasks, taskPath, tasksHandlers, type TasksApi } from './hkbTasks'

const task = (id: number, extra: Partial<HkbTask> = {}): HkbTask => ({
  id, key: `k${id}`, title: `Task ${id}`, type: 'other', status: 'todo', priority: 'low', project: '', due: null,
  next_action: '', summary: '', source_url: '', categories: [], body: `thân ${id}\n`, version: 1, ...extra
})
const index = (tasks: HkbTask[]): Index => ({
  docs: [], tasks: tasks.map((t) => ({ id: t.id, version: t.version })), types: [{ slug: 'other', label: 'Khác' }],
  statuses: ['todo', 'doing', 'done'], priorities: ['low', 'high'], readonly: []
})

/** HKB holding `tasks`; saves bump the version, as HKB does; `expected` is checked when given. */
function fakeHkb(tasks: HkbTask[]) {
  const saves: { id: number | null; changes: Record<string, unknown>; expected: number | null }[] = []
  let next = 100
  const api: TasksApi & { saves: typeof saves; tasks: HkbTask[] } = {
    saves,
    tasks,
    async fetch(_docs, ids) { return { docs: [], tasks: tasks.filter((t) => ids.includes(t.id)).map((t) => ({ ...t })) } },
    async saveTask(id, changes, expected) {
      saves.push({ id, changes, expected })
      if (id === null) {
        const t = task(next++, { ...(changes as Partial<HkbTask>), body: String(changes['body'] ?? '') })
        tasks.push(t)
        return { task: { ...t } }
      }
      const t = tasks.find((x) => x.id === id)
      if (!t) throw new Refused(404, `Không có task ${id}`)
      if (expected !== null && expected !== t.version) return { conflict: true, version: t.version }
      Object.assign(t, changes, { version: t.version + 1 })
      return { task: { ...t } }
    }
  }
  return api
}
const started = async (api: TasksApi & { tasks: HkbTask[] }, changed: number[] = []) => {
  const store = createTasks(api, { onChange: (id) => changed.push(id), log: () => undefined })
  await store.feed.reload(index(api.tasks))
  return store
}
const host = { saveFile: async () => null }

describe('HKB tasks in place', () => {
  it('shows HKB tasks as the database HKB/Tasks', async () => {
    const api = fakeHkb([task(2, { categories: ['Việc nhà'], status: 'waiting' }), task(10)])
    const store = await started(api)
    const db = store.database()
    expect(db.path).toBe('HKB/Tasks')
    expect(db.rows.map((r) => r.id)).toEqual(['task-2', 'task-10'])
    expect(db.rows[0].values).toMatchObject({ title: 'Task 2', hkb_id: 2, categories: ['Việc nhà'] })
    const status = db.schema.columns.find((c) => c.id === 'status')!
    expect(status.options).toEqual(['todo', 'doing', 'done', 'waiting']) // a value HKB holds still shows
    expect(db.schema.columns.find((c) => c.id === 'categories')!.options).toEqual(['Việc nhà'])
  })

  it('sends one cell, without a version, and refuses the columns HKB owns', async () => {
    const api = fakeHkb([task(1)])
    const store = await started(api)
    const t = await store.saveCell(1, 'status', 'done')
    expect(api.saves).toEqual([{ id: 1, changes: { status: 'done' }, expected: null }])
    expect(t.status).toBe('done')
    expect(store.get(1)!.status).toBe('done')
    await store.saveCell(1, 'categories', 'A, B')
    expect(api.saves[1].changes).toEqual({ categories: ['A', 'B'] })
    await expect(store.saveCell(1, 'key', 'x')).rejects.toThrow('không sửa được')
    await expect(store.saveCell(1, 'hkb_id', 5)).rejects.toThrow('không sửa được')
    await expect(store.saveCell(9, 'status', 'done')).rejects.toThrow('không còn trên HKB')
  })

  it('saves a page body over the body it was opened with, not over the task version', async () => {
    const api = fakeHkb([task(1)])
    const store = await started(api)
    const base = bodyVersion('thân 1\n')
    api.tasks[0].status = 'done' // HKB changed another field meanwhile: the body still goes in
    api.tasks[0].version = 5
    const v = await store.saveBody(1, 'thân mới\n', base)
    expect(api.saves).toEqual([{ id: 1, changes: { body: 'thân mới\n' }, expected: 5 }])
    expect(v).toBe(bodyVersion('thân mới\n'))
    expect(store.get(1)!.body).toBe('thân mới\n')
    // the body changed in HKB since the page opened: nothing is overwritten, and the cache shows HKB's body
    api.tasks[0].body = 'AI sửa\n'
    api.tasks[0].version = 9
    await expect(store.saveBody(1, 'của tôi\n', v)).rejects.toThrow('HKB_CHANGED')
    expect(api.saves).toHaveLength(1)
    expect(store.get(1)!.body).toBe('AI sửa\n')
    await expect(store.saveBody(1, 'x', null)).rejects.toThrow('HKB_CHANGED')
    // the same text (beyond a trailing newline) sends nothing
    expect(await store.saveBody(1, 'AI sửa', bodyVersion('AI sửa\n'))).toBe(bodyVersion('AI sửa\n'))
    expect(api.saves).toHaveLength(1)
  })

  it('reads again when another field changes between its read and its save', async () => {
    const api = fakeHkb([task(1)])
    const store = await started(api)
    const save = api.saveTask
    let once = true
    api.saveTask = async (id, changes, expected) => {
      if (once) { once = false; api.tasks[0].version++ } // a status change landed in between
      return save(id, changes, expected)
    }
    await store.saveBody(1, 'mới\n', bodyVersion('thân 1\n'))
    expect(api.tasks[0].body).toBe('mới\n')
  })

  it('never creates a task without a name', async () => {
    const api = fakeHkb([])
    const store = await started(api)
    await expect(store.create({})).rejects.toThrow('cần có tên')
    await expect(store.create({ title: '  ', due: '2026-12-11' })).rejects.toThrow('cần có tên')
    expect(api.saves).toEqual([])
  })

  it('creates a task from a new row', async () => {
    const api = fakeHkb([])
    const store = await started(api)
    const t = await store.create({ title: 'Mới', status: 'doing', hkb_id: 3, key: 'x' })
    expect(api.saves[0]).toEqual({ id: null, changes: { title: 'Mới', status: 'doing' }, expected: null })
    expect(store.get(t.id)!.title).toBe('Mới')
  })

  it('follows the feed: a changed task is read again, a gone one dropped', async () => {
    const api = fakeHkb([task(1), task(2)])
    const changed: number[] = []
    const store = await started(api, changed)
    changed.length = 0
    Object.assign(api.tasks[0], { title: 'Đổi trên HKB', version: 2 })
    await store.feed.apply([{ id: 1, version: 2 }, { id: 2, version: null }])
    expect(store.get(1)!.title).toBe('Đổi trên HKB')
    expect(store.get(2)).toBeUndefined()
    expect(changed.sort()).toEqual([1, 2])
    // a reload without a task drops it too
    await store.feed.reload(index([]))
    expect(store.list()).toEqual([])
  })

  it('says whether the page text changed, or only the properties', async () => {
    const api = fakeHkb([task(1)])
    const seen: [number, boolean][] = []
    const store = createTasks(api, { onChange: (id, body) => seen.push([id, body]), log: () => undefined })
    await store.feed.reload(index(api.tasks))
    Object.assign(api.tasks[0], { status: 'done', version: 2 })
    await store.feed.apply([{ id: 1, version: 2 }])
    Object.assign(api.tasks[0], { body: 'mới\n', version: 3 })
    await store.feed.apply([{ id: 1, version: 3 }])
    await store.feed.apply([{ id: 1, version: null }])
    expect(seen).toEqual([[1, true], [1, false], [1, true], [1, true]]) // came, status, text, gone
  })

  it('announces a property HKB changed around a body save, which the feed then finds already known', async () => {
    const api = fakeHkb([task(1, { body: 'a\n' })])
    const seen: [number, boolean][] = []
    const store = createTasks(api, { onChange: (id, body) => seen.push([id, body]), log: () => undefined })
    await store.feed.reload(index(api.tasks))
    seen.length = 0
    Object.assign(api.tasks[0], { status: 'done', version: 2 }) // before the feed tells
    await store.saveBody(1, 'b\n', bodyVersion('a\n'))
    await store.feed.apply([{ id: 1, version: 2 }, { id: 1, version: 3 }])
    expect(store.get(1)!.status).toBe('done')
    expect(seen).toEqual([[1, false]])
    // a cell save bringing back a page text HKB changed meanwhile: the open pages hear it
    seen.length = 0
    Object.assign(api.tasks[0], { body: 'AI viết\n', version: api.tasks[0].version + 1 })
    await store.saveCell(1, 'priority', 'high')
    expect(seen).toEqual([[1, true]])
    expect(store.get(1)!.body).toBe('AI viết\n')
    // a cell save changing only its cell announces nothing more (the server tells the tables)
    seen.length = 0
    await store.saveCell(1, 'priority', 'low')
    expect(seen).toEqual([])
    // a save that changes only the body announces nothing (the page that saved knows)
    seen.length = 0
    await store.saveBody(1, 'c\n', bodyVersion('AI viết\n'))
    expect(seen).toEqual([])
  })

  it('gets task news from the documents\' feed loop, and opens without tasks when HKB is down', async () => {
    const tasks = [task(1)]
    const t = fakeHkb(tasks)
    let round = 0
    const api: DocsApi = {
      index: async () => index(tasks),
      fetch: async (docs, ids) => ({ docs: [], tasks: (await t.fetch(docs, ids)).tasks }),
      saveDoc: async () => ({ version: 'x' }),
      changes: async (after) => {
        if (after === null) return { cursor: 'c0' }
        if (round++ === 0) { Object.assign(tasks[0], { title: 'Mới', version: 2 }); return { cursor: 'c1', docs: [], tasks: [{ id: 1, version: 2 }] } }
        await new Promise((ok) => setTimeout(ok, 20))
        return { cursor: after, docs: [], tasks: [] }
      }
    }
    const store = createTasks(t, { log: () => undefined })
    const docs = createDocs(api, { tasks: store.feed, log: () => undefined })
    docs.start()
    await store.ready()
    for (let i = 0; i < 50 && store.get(1)?.title !== 'Mới'; i++) await new Promise((ok) => setTimeout(ok, 10))
    expect(store.get(1)!.title).toBe('Mới')
    docs.stop()

    const down: DocsApi = { ...api, changes: async () => { throw new Error('mạng lỗi') } }
    const empty = createTasks(t, { log: () => undefined })
    const d2 = createDocs(down, { tasks: empty.feed, log: () => undefined, retryMs: 5 })
    d2.start()
    await empty.ready() // does not hang
    d2.stop()
    expect(empty.list()).toEqual([])
  })
})

describe('HKB/Tasks handlers', () => {
  const disk = () => {
    const calls: string[] = []
    const orig = new Proxy({} as Record<string, (...a: unknown[]) => unknown>, {
      get: (_t, ch: string) => (...a: unknown[]) => {
        calls.push(`${ch} ${String(a[0] ?? '')}`)
        if (ch === 'db:list') return [{ path: 'Notes/Việc', name: 'Việc' }, { path: 'HKB/Tasks', name: 'Tasks' }]
        if (ch === 'links:pages') return ['Notes/a.md', 'HKB/Tasks/task-1.md']
        if (ch === 'search:query' || ch === 'links:backlinks') return []
        return 'disk'
      }
    })
    return { orig, calls }
  }

  it('reads and writes the database and its row pages in HKB', async () => {
    const api = fakeHkb([task(1, { title: 'Gọi khách hàng' })])
    const store = await started(api)
    const { orig, calls } = disk()
    const h = tasksHandlers(orig, store, host)
    expect(await h['db:list']()).toEqual([{ path: 'Notes/Việc', name: 'Việc' }, { path: 'HKB/Tasks', name: 'Tasks', icon: '✅' }])
    expect(((await h['db:read']('HKB/Tasks')) as { rows: unknown[] }).rows).toHaveLength(1)
    expect(await h['db:read']('Notes/Việc')).toBe('disk')
    expect(await h['db:updateCell']('HKB/Tasks', 'task-1', 'status', 'done')).toBe('task-1')
    expect(api.tasks[0].status).toBe('done')
    await expect(h['db:updateCell']('HKB/Tasks', '../x', 'status', 'done')).rejects.toThrow('Không có task')
    const row = (await h['db:addRow']('HKB/Tasks', undefined, { title: 'Dòng mới' })) as { id: string }
    expect(row.id).toBe('task-100')
    const page = (await h['pages:read']('HKB/Tasks/task-1.md')) as { body: string; hkb: { version: string } }
    expect(page.body).toBe('thân 1\n')
    expect(page.hkb.version).toBe(bodyVersion('thân 1\n'))
    expect(await h['pages:write']('HKB/Tasks/task-1.md', {}, 'sửa\n', page.hkb.version)).toEqual({ hkb: { version: bodyVersion('sửa\n') } })
    await expect(h['pages:write']('HKB/Tasks/task-1.md', {}, 'lại\n', page.hkb.version)).rejects.toThrow('HKB_CHANGED')
    await expect(h['pages:read']('HKB/Tasks/schema.json')).rejects.toThrow('Không có task')
    expect(await h['history:list']('HKB/Tasks/task-1.md')).toEqual([])
    expect(await h['links:pages']()).toEqual(['Notes/a.md', 'HKB/Tasks/task-1.md', 'HKB/Tasks/task-100.md'])
    const hits = (await h['search:query']('goi khach')) as { path: string; kind: string }[]
    expect(hits).toEqual([expect.objectContaining({ path: 'HKB/Tasks/task-1.md', kind: 'row', where: 'HKB/Tasks' })])
    expect(calls.filter((c) => c.startsWith('db:updateCell') || c.startsWith('pages:'))).toEqual([])
  })

  it('refuses what is done in HKB, and only on HKB/Tasks', async () => {
    const store = await started(fakeHkb([task(1)]))
    const { orig, calls } = disk()
    const h = tasksHandlers(orig, store, host)
    expect(() => h['db:deleteRow']('HKB/Tasks', 'task-1')).toThrow('làm trên HKB')
    expect(() => h['db:updateSchema']('HKB/Tasks', [])).toThrow('làm trên HKB')
    expect(() => h['db:rename']('HKB/Tasks', 'x')).toThrow('làm trên HKB')
    expect(() => h['pages:delete']('HKB/Tasks/task-1.md')).toThrow('làm trên HKB')
    expect(() => h['pages:create']('HKB/Tasks/x.md')).toThrow('làm trên HKB')
    expect(() => h['files:move']('Notes/a.md', 'HKB/Tasks')).toThrow('làm trên HKB')
    h['db:deleteRow']('Notes/Việc', 'r1')
    expect(calls).toEqual(['db:deleteRow Notes/Việc'])
  })

  it('shows links between workspace pages, HKB documents and task pages as backlinks', async () => {
    const root = mkdtempSync(join(tmpdir(), 'hkbtl-'))
    mkdirSync(join(root, 'Notes'))
    writeFileSync(join(root, 'Notes/a.md'), 'xem [[task-2]]\n')
    const store = await started(fakeHkb([task(1, { body: 'Xem [[index]] và [[task-2]]\n' }), task(2)]))
    const docBody = '# Mục lục\n\n[[task-1]]\n'
    const docs = { ready: async () => undefined, list: () => ['knowledge/index.md'], get: () => ({ body: docBody, version: 'v1', readonly: false }) } as unknown as HkbDocs
    const core: Record<string, (...a: any[]) => unknown> = {
      'links:pages': () => allPages(root),
      'links:backlinks': (page: string, extra?: string[]) => backlinks(root, page, extra)
    }
    const h = tasksHandlers({ ...core, ...hkbHandlers(core, docs) }, store, host)
    expect(await h['links:backlinks']('HKB/Tasks/task-1.md')).toEqual([{ path: 'HKB/knowledge/index.md', title: 'HKB/knowledge/index' }])
    // a workspace page and a task body linking to a task
    expect(await h['links:backlinks']('HKB/Tasks/task-2.md')).toEqual([{ path: 'HKB/Tasks/task-1.md', title: 'Task 1' }, { path: 'Notes/a.md', title: 'Notes/a' }])
    // a task body linking to a document
    expect(await h['links:backlinks']('HKB/knowledge/index.md')).toEqual([{ path: 'HKB/Tasks/task-1.md', title: 'Task 1' }])
  })

  it('names task pages by number only', () => {
    expect(taskPath('HKB/Tasks/task-12.md')).toBe(12)
    expect(taskPath('HKB/Tasks/task-012.md')).toBeNull()
    expect(taskPath('HKB/Tasks/sub/task-1.md')).toBeNull()
    expect(taskPath('HKB/knowledge/task-1.md')).toBeNull()
  })
})
