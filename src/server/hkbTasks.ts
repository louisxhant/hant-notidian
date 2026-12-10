/**
 * HKB tasks read and written in place (hant-notidian#95): the database `HKB/Tasks` and its row pages are built from
 * HKB's tasks table in memory, as the documents are (`hkbDocs.ts`); nothing is written to the workspace. HKB's change
 * feed keeps them current, so a task HKB changes (MCP, its web, mail) shows in an open table or page at once.
 *
 * - A cell edit sends that one field: HKB's other changes stay (no version needed, as in HKB's own tools).
 * - A page body is saved over the body it was opened with: when HKB changed the body meanwhile nothing is overwritten
 *   (`HKB_CHANGED`) and the page lets the owner choose, as for a document. A change of another field does not count.
 * - Sensitive tasks never leave HKB; deleting a task, or changing the table's columns, is done in HKB.
 */
import type { Column, Database, Row, Schema } from '../main/databases'
import type { TypedHit } from '../main/search'
import { foldD } from '../main/search'
import { toCsv, validateRows } from '../main/dbtools'
import { extractLinks, findPage, resolveFromPage } from '../main/linkpaths'
import { Refused, TASKS, rowChanges, rowValues, sha, tasksSchema, type HkbApi, type HkbTask, type Index } from './hkb'
import { createCache } from './hkbCache'
import { HKB_CHANGED, type FeedPart, type TaskChange } from './hkbDocs'

export type TasksApi = Pick<HkbApi, 'fetch' | 'saveTask'>

export interface HkbTasks {
  /** Follows HKB's change feed (handed to `createDocs`). */
  feed: FeedPart
  ready(): Promise<void>
  list(): HkbTask[]
  get(id: number): HkbTask | undefined
  /** The table as Notidian databases show it. */
  database(): Database
  /** One cell; returns the task as HKB holds it now. */
  saveCell(id: number, column: string, value: unknown): Promise<HkbTask>
  /** The page body, over the body version `base` it was opened at; returns the new body version. */
  saveBody(id: number, body: string, base: string | null | undefined): Promise<string>
  create(values: Record<string, unknown>): Promise<HkbTask>
}

/** Version of a task page: its body only, so a status change made meanwhile does not stop the owner's text. */
export const bodyVersion = (body: string) => `b${sha(body.trim()).slice(0, 16)}`
export const rowId = (id: number) => `task-${id}`
export const taskOf = (row: string): number | null => {
  const m = /^task-([1-9]\d{0,15})$/.exec(row)
  return m ? Number(m[1]) : null
}
/** The task a page path names (`HKB/Tasks/task-12.md`), or null. */
export const taskPath = (rel: unknown): number | null =>
  typeof rel === 'string' && rel.startsWith(`${TASKS}/`) && rel.endsWith('.md') ? taskOf(rel.slice(TASKS.length + 1, -3)) : null
const EDITABLE = new Set(['title', 'status', 'type', 'priority', 'project', 'due', 'next_action', 'categories', 'summary', 'source_url'])

/** `onChange`: `body` tells whether the page text changed (or the task came or went), not only its properties. */
export function createTasks(api: TasksApi, opts: { onChange?: (id: number, body: boolean) => void; log?: (msg: string) => void; retryMs?: number } = {}): HkbTasks {
  const log = opts.log ?? ((m: string) => console.log(`[hkb] ${m}`))
  const cache = createCache<number, HkbTask>({
    fetch: async (ids) => {
      const out: { key: number; value: HkbTask }[] = []
      for (let i = 0; i < ids.length; i += 500) for (const t of (await api.fetch([], ids.slice(i, i + 500))).tasks) out.push({ key: t.id, value: t })
      return out
    },
    onChange: opts.onChange && ((id, before) => {
      const now = cache.get(id)
      opts.onChange!(id, !before || !now || before.body.trim() !== now.body.trim())
    }),
    log,
    retryMs: opts.retryMs
  })
  let meta: Pick<Index, 'types' | 'statuses' | 'priorities'> = { types: [], statuses: [], priorities: [] }
  let firstDone!: () => void
  const first = new Promise<void>((ok) => { firstDone = ok })

  const feed: FeedPart = {
    async reload(ix) {
      meta = { types: ix.types, statuses: ix.statuses, priorities: ix.priorities }
      const remote = new Set(ix.tasks.map((t) => t.id))
      const gone = cache.keys().filter((id) => !remote.has(id)).map((key) => ({ key, version: null }))
      await cache.apply([...gone, ...ix.tasks.map((t) => ({ key: t.id, version: t.version }))])
      firstDone()
    },
    settled: () => firstDone(),
    apply: (news: TaskChange[]) => cache.apply(news.map((t) => ({ key: t.id, version: t.version }))),
    start: () => cache.start(),
    stop: () => cache.stop()
  }
  /**
   * Put what a save got back: it may carry what HKB changed meanwhile (another property, or the page text), which the
   * feed then finds already in the cache and never announces; the pages and tables hear it here. `own`: what the save
   * itself changed, which the page that saved knows (`body`) and whose tables the server tells (`props`).
   */
  const keepSaved = (id: number, t: HkbTask, own: 'body' | 'props') => {
    const before = cache.get(id)
    cache.set(id, t)
    if (!before) return
    const props = (x: HkbTask) => JSON.stringify(rowValues(x))
    if (own === 'props' && before.body.trim() !== t.body.trim()) opts.onChange?.(id, true)
    else if (own === 'body' && props(before) !== props(t)) opts.onChange?.(id, false)
  }
  const list = () => cache.keys().sort((a, b) => a - b).map((id) => cache.get(id)!)
  const need = (id: number) => {
    const t = cache.get(id)
    if (!t) throw new Error(`Task ${id} không còn trên HKB (hoặc là task nhạy cảm)`)
    return t
  }
  /** HKB refused (a sensitive task, a value it does not take): say why in the owner's words. */
  const why = (e: unknown, id: number | null) => {
    if (e instanceof Refused && e.byHkb && e.status === 404) return new Error(`Task ${id} không còn trên HKB`)
    if (e instanceof Refused && e.byHkb && e.status !== 403) return new Error(`HKB không nhận: ${e.message}`)
    if (e instanceof Refused && e.byHkb && e.message !== 'Forbidden') return new Error(e.message)
    return e
  }

  return {
    feed,
    ready: () => first,
    list,
    get: (id) => cache.get(id),
    database() {
      const tasks = list()
      const categories = [...new Set(tasks.flatMap((t) => t.categories ?? []))].sort()
      const schema = tasksSchema({ ...meta, docs: [], tasks: [], readonly: [] }, categories) as unknown as Schema
      // HKB's option lists are what it accepts; a value only some tasks carry still shows
      for (const c of schema.columns as Column[]) {
        if (c.type !== 'select' || !c.options) continue
        for (const t of tasks) { const v = (t as unknown as Record<string, unknown>)[c.id]; if (typeof v === 'string' && v && !c.options.includes(v)) c.options.push(v) }
      }
      const rows: Row[] = tasks.map((t) => ({ id: rowId(t.id), values: rowValues(t) }))
      return { path: TASKS, schema, rows }
    },
    async saveCell(id, column, value) {
      if (!EDITABLE.has(column)) throw new Error(`Cột này của task HKB không sửa được ở Notes`)
      const cur = need(id)
      const base = rowValues(cur)
      const changes = rowChanges({ ...base, [column]: value }, base)
      if (!Object.keys(changes).length) return cur
      return cache.saving(id, async () => {
        const r = await api.saveTask(id, changes, null).catch((e) => { throw why(e, id) })
        if (!r.task) throw new Error(`HKB không ghi task ${id}`)
        keepSaved(id, r.task, 'props')
        return r.task
      })
    },
    async saveBody(id, body, base) {
      need(id)
      // without the version the page was read at, nothing says what this text replaces: never guess
      if (!base) throw new Error(`${HKB_CHANGED}: không biết nội dung task ${id} đang sửa dựa trên bản nào`)
      return cache.saving(id, async () => {
        // HKB's version moves with every field: compare bodies, and save over the version just read
        for (let tries = 0; tries < 3; tries++) {
          const now = (await api.fetch([], [id])).tasks.find((t) => t.id === id)
          if (!now) throw new Error(`Task ${id} không còn trên HKB (hoặc là task nhạy cảm)`)
          if (bodyVersion(now.body) !== base) {
            await cache.refresh(id, true).catch(() => undefined) // the page then shows what HKB holds now
            throw new Error(`${HKB_CHANGED}: HKB vừa sửa nội dung task ${id}`)
          }
          if (now.body.trim() === body.trim()) { if (cache.get(id)?.version !== now.version) keepSaved(id, now, 'body'); return bodyVersion(now.body) }
          const r = await api.saveTask(id, { body }, now.version).catch((e) => { throw why(e, id) })
          if (r.conflict) continue // another field changed between the read and the save: read again
          if (!r.task) throw new Error(`HKB không ghi task ${id}`)
          keepSaved(id, r.task, 'body')
          return bodyVersion(r.task.body)
        }
        throw new Error(`${HKB_CHANGED}: task ${id} đang được sửa liên tục trên HKB, thử lại sau`)
      })
    },
    async create(values) {
      const changes = rowChanges(values, {})
      for (const k of Object.keys(changes)) if (!EDITABLE.has(k)) delete changes[k]
      // a task cannot be deleted from Notes: a click must not leave an empty one in HKB
      if (!String(changes['title'] ?? '').trim()) throw new Error('Task HKB mới cần có tên')
      const r = await api.saveTask(null, changes, null).catch((e) => { throw why(e, null) })
      if (!r.task) throw new Error('HKB không tạo task')
      cache.set(r.task.id, r.task)
      return r.task
    }
  }
}

const fold = (s: string) => foldD(s).normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()

/** Search tasks the way the workspace index matches: every word, accents ignored. */
export function searchTasks(tasks: HkbTasks, q: string): TypedHit[] {
  const words = fold(q).split(/\s+/).filter(Boolean)
  if (!words.length) return []
  const out: TypedHit[] = []
  for (const t of tasks.list()) {
    const text = `${t.title}\n${t.next_action}\n${t.summary}\n${t.body}`
    const hay = fold(text)
    if (!words.every((w) => hay.includes(w))) continue
    const snippet = (t.next_action || t.summary || t.body).slice(0, 160).replace(/\s+/g, ' ').trim()
    out.push({ path: `${TASKS}/${rowId(t.id)}.md`, title: t.title || rowId(t.id), snippet, kind: 'row', where: TASKS })
  }
  return out
}

type Handler = (...args: any[]) => unknown
const NOT_HERE = (what: string) => new Error(`Task HKB: ${what} làm trên HKB, Notes chưa hỗ trợ`)
const isTasks = (rel: unknown) => rel === TASKS
const inTasks = (rel: unknown) => typeof rel === 'string' && (rel === TASKS || rel.startsWith(`${TASKS}/`))

/** Handlers for `HKB/Tasks` and its row pages, laid over the others; every other path passes through. */
export function tasksHandlers(orig: Record<string, Handler>, tasks: HkbTasks, host: { saveFile(name: string, data: string, filters?: { name: string; extensions: string[] }[]): Promise<string | null> }): Record<string, Handler> {
  const taskPages = () => tasks.list().map((t) => `${TASKS}/${rowId(t.id)}.md`)
  const allPages = async () => [...((await orig['links:pages']()) as string[]).filter((p) => !inTasks(p)), ...taskPages()]
  const refuse = (channel: string, what: string) => (rel: unknown, ...rest: unknown[]) => {
    if (inTasks(rel)) throw NOT_HERE(what)
    return orig[channel](rel, ...rest)
  }
  const onDb = (channel: string, fn: (...rest: any[]) => unknown) => async (rel: unknown, ...rest: unknown[]) => {
    if (!isTasks(rel)) return orig[channel](rel, ...rest)
    await tasks.ready()
    return fn(...rest)
  }
  const onPage = (channel: string, fn: (id: number, ...rest: any[]) => unknown) => async (rel: unknown, ...rest: unknown[]) => {
    const id = taskPath(rel)
    if (id === null) {
      if (inTasks(rel)) throw new Error(`Không có task ${String(rel)}`)
      return orig[channel](rel, ...rest)
    }
    await tasks.ready()
    return fn(id, ...rest)
  }
  const task = (id: number) => {
    const t = tasks.get(id)
    if (!t) throw new Error(`Task ${id} không còn trên HKB (hoặc là task nhạy cảm)`)
    return t
  }
  const cellId = (row: unknown) => {
    const id = typeof row === 'string' ? taskOf(row) : null
    if (id === null) throw new Error(`Không có task ${String(row)}`)
    return id
  }
  return {
    'db:list': async () => {
      const disk = ((await orig['db:list']()) as { path: string; name: string; icon?: string }[]).filter((d) => !inTasks(d.path))
      return [...disk, { path: TASKS, name: 'Tasks', icon: '✅' }]
    },
    'db:read': onDb('db:read', () => tasks.database()),
    'db:validate': onDb('db:validate', () => validateRows(tasks.database())),
    'db:templates': onDb('db:templates', () => []),
    'db:updateCell': onDb('db:updateCell', async (row: unknown, col: unknown, v: unknown) => {
      await tasks.saveCell(cellId(row), String(col), v)
      return row // a task row is named by its number: a new title never renames it
    }),
    'db:addRow': onDb('db:addRow', async (_template: unknown, extra?: Record<string, unknown>) => {
      const t = await tasks.create(extra && typeof extra === 'object' ? extra : {})
      return { id: rowId(t.id), values: rowValues(t) }
    }),
    'db:exportCsv': onDb('db:exportCsv', async () => {
      const db = tasks.database()
      const file = await host.saveFile('Tasks.csv', toCsv(db), [{ name: 'CSV', extensions: ['csv'] }])
      return file ? { file, rows: db.rows.length } : null
    }),
    'db:setIcon': refuse('db:setIcon', 'đặt icon'),
    'db:rename': refuse('db:rename', 'đổi tên'),
    'db:updateSchema': refuse('db:updateSchema', 'đổi cột'),
    'db:settings': refuse('db:settings', 'đổi thiết lập bảng'),
    'db:renameKey': refuse('db:renameKey', 'đổi mã cột'),
    'db:delete': refuse('db:delete', 'xoá bảng'),
    'db:reveal': refuse('db:reveal', 'mở thư mục'),
    'db:saveTemplate': refuse('db:saveTemplate', 'lưu mẫu'),
    'db:deleteTemplate': refuse('db:deleteTemplate', 'xoá mẫu'),
    'db:pressButton': refuse('db:pressButton', 'bấm nút'),
    'db:deleteRow': refuse('db:deleteRow', 'xoá task (đặt trạng thái cancelled)'),
    'db:importCsv': (rel: unknown, ...rest: unknown[]) => {
      if (inTasks(rel)) throw NOT_HERE('nhập CSV')
      return orig['db:importCsv'](rel, ...rest)
    },
    'pages:read': onPage('pages:read', (id) => {
      const t = task(id)
      return { path: `${TASKS}/${rowId(id)}.md`, data: {}, body: t.body, hkb: { version: bodyVersion(t.body), readonly: false } }
    }),
    'pages:readRaw': onPage('pages:readRaw', (id) => task(id).body),
    // frontmatter is Notidian's: only the body goes to HKB (the properties go through db:updateCell)
    'pages:write': onPage('pages:write', (id, _data: unknown, body: string, base?: string | null) =>
      tasks.saveBody(id, String(body), base ?? null).then((version) => ({ hkb: { version } }))),
    'pages:create': refuse('pages:create', 'tạo trang (thêm dòng trong bảng Tasks)'),
    'pages:syncTitle': onPage('pages:syncTitle', (id) => ({ path: `${TASKS}/${rowId(id)}.md`, renamed: false })),
    'pages:relinkPending': (from: string, to: string, page: string, text: string) =>
      taskPath(page) !== null ? text : orig['pages:relinkPending'](from, to, page, text),
    'pages:rename': refuse('pages:rename', 'đổi tên'),
    'pages:delete': refuse('pages:delete', 'xoá'),
    'pages:duplicate': refuse('pages:duplicate', 'nhân bản'),
    'pages:setIcon': refuse('pages:setIcon', 'đặt icon'),
    'history:list': onPage('history:list', () => []),
    'history:read': refuse('history:read', 'xem lịch sử'),
    'history:restore': refuse('history:restore', 'khôi phục phiên bản'),
    'comments:list': onPage('comments:list', () => []),
    'comments:add': refuse('comments:add', 'bình luận'),
    'comments:reply': refuse('comments:reply', 'bình luận'),
    'comments:resolve': refuse('comments:resolve', 'bình luận'),
    'attach:save': refuse('attach:save', 'đính kèm tệp'),
    'files:readText': refuse('files:readText', 'mở dạng văn bản'),
    'files:writeText': refuse('files:writeText', 'sửa dạng văn bản'),
    'files:create': refuse('files:create', 'tạo tệp'),
    'files:move': (rel: unknown, toDir: unknown, ...rest: unknown[]) => {
      if (inTasks(rel) || inTasks(toDir)) throw NOT_HERE('chuyển chỗ')
      return orig['files:move'](rel, toDir, ...rest)
    },
    'folders:create': refuse('folders:create', 'tạo thư mục'),
    'links:pages': async () => {
      await tasks.ready()
      return allPages()
    },
    // the others know no task page: links from HKB documents and task bodies are resolved here, with them
    'links:backlinks': async (page: string) => {
      await tasks.ready()
      // the others (workspace pages, HKB documents) resolve their links knowing the task pages too
      const out = new Map(((await orig['links:backlinks'](page, taskPages())) as { path: string; title: string }[]).map((b) => [b.path, b]))
      const all = await allPages()
      const sources = [
        ...tasks.list().map((t) => ({ path: `${TASKS}/${rowId(t.id)}.md`, body: t.body, title: t.title || rowId(t.id) }))
      ]
      for (const s of sources) {
        if (s.path === page || out.has(s.path)) continue
        if (extractLinks(s.body).some((l) => (l.kind === 'wiki' ? findPage(l.target, all, s.path) : resolveFromPage(s.path, l.target)) === page)) out.set(s.path, { path: s.path, title: s.title })
      }
      return [...out.values()].sort((a, b) => a.path.localeCompare(b.path, 'vi'))
    },
    'search:query': async (q: string) => {
      const hits = ((await orig['search:query'](q)) as TypedHit[]).filter((h) => !inTasks(h.path))
      await tasks.ready()
      return [...hits, ...searchTasks(tasks, String(q))]
    }
  }
}
