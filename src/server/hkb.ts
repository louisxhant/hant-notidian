/**
 * HKB mirror (louisxhant/hant-copy#97): HKB documents become pages under `HKB/` and HKB tasks the database
 * `HKB/Tasks`, so every Notidian feature (search, links, views) works on them. What the owner edits there is sent
 * back to HKB through its internal API, which records revisions as for any HKB write; HKB stays the source of truth.
 *
 * - A document edited on both sides: HKB's text stays in the page and the Notidian edit is kept next to it as
 *   `<name>-NOTIDIAN.md`, which the conflict panel shows. `knowledge/journal.md` is read-only (HKB writes it with
 *   log_session): an edit there is kept the same way.
 * - A task row: only the properties changed in Notidian are sent, so HKB's other changes stay. When the page body
 *   was changed on both sides, HKB's body stays and the Notidian body is kept in `HKB/Xung đột/`.
 * - Deleting or renaming an HKB page or row in Notidian does not delete anything in HKB: the next round writes it back.
 */
import { createHash } from 'crypto'
import { promises as fs } from 'fs'
import { request as httpRequest } from 'http'
import { request as httpsRequest } from 'https'
import { dirname, join } from 'path'
import matter from 'gray-matter'
import { safeJoin } from '../main/workspace'

export const MIRROR = 'HKB'
export const TASKS = `${MIRROR}/Tasks`
const CONFLICTS = `${MIRROR}/Xung đột`
/** `<name>-NOTIDIAN.md`, then `-NOTIDIAN-2.md`…: the conflict panel reads `-<MACHINE>.md` copies. */
export const COPY = /-NOTIDIAN(?:-\d+)?\.md$/
const DOC_PATH = /^(?:[A-Za-z0-9][A-Za-z0-9_-]*\/){0,3}[A-Za-z0-9][A-Za-z0-9._-]*\.md$/

export interface HkbConfig {
  url: string // e.g. http://127.0.0.1:8743
  host?: string // Host header HKB expects (kb.hantsolo.com)
  key: string
}

export interface Index {
  docs: { path: string; version: string }[]
  tasks: { id: number; version: number }[]
  types: { slug: string; label: string }[]
  statuses: string[]
  priorities: string[]
  readonly: string[]
}
export interface HkbTask {
  id: number; key: string; title: string; type: string; status: string; priority: string; project: string
  due: string | null; next_action: string; summary: string; source_url: string; categories: string[]; body: string
  version: number
}
export interface HkbApi {
  index(): Promise<Index>
  fetch(docs: string[], tasks: number[]): Promise<{ docs: { path: string; body: string; version: string }[]; tasks: HkbTask[] }>
  saveDoc(path: string, body: string, expected: string | null): Promise<{ version?: string; conflict?: boolean }>
  saveTask(id: number | null, changes: Record<string, unknown>, expected: number | null): Promise<{ task?: HkbTask; conflict?: boolean; version?: number }>
}

/** Thrown for an answer HKB refused (bad path, read-only document…), as opposed to a network error. */
export class Refused extends Error {
  constructor(public status: number, message: string) { super(message) }
}

export function httpApi(cfg: HkbConfig): HkbApi {
  const call = (method: 'GET' | 'POST', path: string, body?: unknown): Promise<any> => new Promise((ok, fail) => {
    const url = new URL(path, cfg.url)
    const data = body === undefined ? undefined : Buffer.from(JSON.stringify(body))
    const req = (url.protocol === 'https:' ? httpsRequest : httpRequest)(url, {
      method,
      headers: {
        'X-Notidian-Key': cfg.key,
        ...(cfg.host ? { Host: cfg.host } : {}),
        ...(data ? { 'Content-Type': 'application/json', 'Content-Length': String(data.length) } : {})
      },
      timeout: 30_000
    }, (res) => {
      const parts: Buffer[] = []
      res.on('data', (c: Buffer) => parts.push(c))
      // a connection cut after the headers ends without 'end': fail, so the round ends and the next one retries
      res.on('error', fail)
      res.on('close', () => { if (!res.complete) fail(new Error('HKB ngắt kết nối giữa chừng')) })
      res.on('end', () => {
        let json: any = {}
        try { json = JSON.parse(Buffer.concat(parts).toString('utf8') || '{}') } catch { /* not JSON */ }
        if ((res.statusCode ?? 500) >= 400) fail(new Refused(res.statusCode ?? 500, json.error || `HKB trả ${res.statusCode}`))
        else ok(json)
      })
    })
    req.on('timeout', () => req.destroy(new Error('HKB không trả lời')))
    req.on('error', fail)
    req.end(data)
  })
  return {
    index: () => call('GET', '/internal/notes/index'),
    fetch: (docs, tasks) => call('POST', '/internal/notes/fetch', { docs, tasks }),
    saveDoc: (path, body, expected) => call('POST', '/internal/notes/doc', { path, body, expected_version: expected }),
    saveTask: (id, changes, expected) => call('POST', '/internal/notes/task', { id, changes, expected_version: expected })
  }
}

/** Task fields shown as columns (HKB field → column). `hkb_id` ties a row file to its task. */
const FIELDS = ['title', 'status', 'type', 'priority', 'project', 'due', 'next_action', 'categories', 'summary', 'source_url', 'key'] as const
type Field = (typeof FIELDS)[number]
const READONLY: Field[] = ['key']

export function tasksSchema(ix: Index, categories: string[]): Record<string, unknown> {
  return {
    name: 'Tasks',
    icon: '✅',
    description: 'Bảng tasks của HKB (chỉ đọc khoá; sửa ở đây được ghi về HKB). Task nhạy cảm không hiện.',
    defaultView: 'table',
    columns: [
      { id: 'title', name: 'Tên', type: 'text' },
      { id: 'status', name: 'Trạng thái', type: 'select', options: ix.statuses },
      { id: 'type', name: 'Loại', type: 'select', options: ix.types.map((t) => t.slug) },
      { id: 'priority', name: 'Ưu tiên', type: 'select', options: ix.priorities },
      { id: 'project', name: 'Dự án', type: 'text' },
      { id: 'due', name: 'Hạn', type: 'date' },
      { id: 'next_action', name: 'Việc tiếp', type: 'text' },
      { id: 'categories', name: 'Category', type: 'multi_select', options: categories },
      { id: 'summary', name: 'Tóm tắt', type: 'text', hidden: true },
      { id: 'source_url', name: 'Nguồn', type: 'url', hidden: true },
      { id: 'key', name: 'Khoá', type: 'text', hidden: true },
      { id: 'hkb_id', name: 'HKB #', type: 'number' }
    ]
  }
}

const sha = (s: string) => createHash('sha256').update(s).digest('hex')

/** A frontmatter value as HKB stores it (gray-matter reads `2026-12-09` as a Date). */
function plain(v: unknown): unknown {
  if (v instanceof Date) return isNaN(v.getTime()) ? null : v.toISOString().replace(/T00:00:00\.000Z$/, '').replace(/\.000Z$/, 'Z')
  if (Array.isArray(v)) return v.map((x) => String(plain(x)))
  return v === undefined ? null : v
}
export function rowValues(task: HkbTask): Record<string, unknown> {
  const out: Record<string, unknown> = {}
  for (const f of FIELDS) out[f] = f === 'due' ? (task.due || null) : task[f]
  out['hkb_id'] = task.id
  return out
}
const same = (a: unknown, b: unknown) => JSON.stringify(plain(a) ?? null) === JSON.stringify(plain(b) ?? null)

/** What the owner changed in a row, against the values last written from HKB. */
export function rowChanges(local: Record<string, unknown>, base: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {}
  for (const f of FIELDS) {
    if (READONLY.includes(f) || same(local[f], base[f])) continue
    let v = plain(local[f])
    if (f === 'categories') v = Array.isArray(v) ? v : v ? String(v).split(',').map((s) => s.trim()).filter(Boolean) : []
    else if (f === 'due') v = v ? String(v) : ''
    else v = v === null ? '' : String(v)
    out[f] = v
  }
  return out
}

interface DocState { version: string; hash: string }
interface TaskState { version: number; hash: string; file: string; values: Record<string, unknown>; body: string }
interface State { docs: Record<string, DocState>; tasks: Record<string, TaskState> }

/** Text of a page without frontmatter (Notidian may add an icon). */
const bodyOf = (text: string) => (text.startsWith('---') ? matter(text).content : text)
const rowText = (values: Record<string, unknown>, body: string) => matter.stringify(body, values)

async function readText(abs: string): Promise<string | null> {
  return fs.readFile(abs, 'utf8').catch(() => null)
}
async function writeAtomic(abs: string, text: string): Promise<void> {
  await fs.mkdir(dirname(abs), { recursive: true })
  const tmp = `${abs}.${process.pid}.${Date.now()}.tmp`
  await fs.writeFile(tmp, text, 'utf8')
  await fs.rename(tmp, abs)
}
async function walk(root: string, dir: string, out: string[]): Promise<void> {
  const entries = await fs.readdir(join(root, dir), { withFileTypes: true }).catch(() => [])
  for (const e of entries) {
    if (e.name.startsWith('.') || e.name.startsWith('_')) continue
    const rel = `${dir}/${e.name}`
    if (e.isDirectory()) await walk(root, rel, out)
    else if (e.isFile() && e.name.endsWith('.md')) out.push(rel)
  }
}
const stamp = () => new Date().toISOString().replace(/[-:]/g, '').slice(0, 13)

export interface Mirror {
  /** One round: pull HKB changes, push Notidian edits. */
  sync(): Promise<{ pulled: number; pushed: number; conflicts: number }>
  start(pollMs: number): void
  stop(): void
}

export function createMirror(root: string, stateFile: string, api: HkbApi, opts: { onChange?: (path: string) => void; log?: (msg: string) => void } = {}): Mirror {
  const log = opts.log ?? ((m: string) => console.log(`[hkb] ${m}`))
  const changed = (p: string) => opts.onChange?.(p)
  let timer: NodeJS.Timeout | null = null
  let running: Promise<{ pulled: number; pushed: number; conflicts: number }> | null = null
  const loadState = async (): Promise<State> => {
    const t = await readText(stateFile)
    try { return t ? (JSON.parse(t) as State) : { docs: {}, tasks: {} } } catch { return { docs: {}, tasks: {} } }
  }
  const saveState = (s: State) => writeAtomic(stateFile, JSON.stringify(s))
  const abs = (rel: string) => safeJoin(root, rel)

  async function syncDocs(ix: Index, state: State, n: { pulled: number; pushed: number; conflicts: number }) {
    const remote = new Map(ix.docs.map((d) => [d.path, d.version]))
    const pull: string[] = []
    const conflicted = new Map<string, string>() // page → hash of the text kept as a copy: HKB's text goes back
    const keepCopy = async (path: string, text: string) => {
      conflicted.set(path, sha(text))
      // a copy not resolved yet stays: the next conflict gets the next free name
      const base = `${MIRROR}/${path}`.replace(/\.md$/, '')
      for (let i = 1; ; i++) {
        const rel = `${base}-NOTIDIAN${i === 1 ? '' : `-${i}`}.md`
        const old = await readText(abs(rel))
        if (old === text) return
        if (old !== null) continue
        await writeAtomic(abs(rel), text)
        changed(rel)
        n.conflicts++
        return
      }
    }
    for (const [path, version] of remote) {
      const rel = `${MIRROR}/${path}`
      const st = state.docs[path]
      const text = await readText(abs(rel))
      if (!st || text === null) { pull.push(path); continue }
      if (sha(text) === st.hash) { if (st.version !== version) pull.push(path); continue }
      // edited in Notidian
      const body = bodyOf(text)
      try {
        if (ix.readonly.includes(path)) throw new Refused(403, 'chỉ đọc')
        const r = await api.saveDoc(path, body, st.version)
        if (r.conflict) { await keepCopy(path, text); pull.push(path); continue }
        state.docs[path] = { version: r.version!, hash: sha(text) }
        n.pushed++
      } catch (e) {
        if (!(e instanceof Refused)) throw e
        log(`không ghi được ${path}: ${e.message}`)
        await keepCopy(path, text)
        pull.push(path)
      }
    }
    // pages added in Notidian under HKB/ become new documents
    const files: string[] = []
    await walk(root, MIRROR, files)
    for (const rel of files) {
      if (rel.startsWith(`${TASKS}/`) || rel.startsWith(`${CONFLICTS}/`) || COPY.test(rel)) continue
      const path = rel.slice(MIRROR.length + 1)
      if (remote.has(path) || !DOC_PATH.test(path)) continue
      const text = (await readText(abs(rel))) ?? ''
      if (state.docs[path] && state.docs[path].hash === sha(text)) continue // refused before and not edited since
      try {
        const r = await api.saveDoc(path, bodyOf(text), null)
        if (r.version) { state.docs[path] = { version: r.version, hash: sha(text) }; remote.set(path, r.version); n.pushed++ }
      } catch (e) {
        if (!(e instanceof Refused)) throw e
        log(`không tạo được ${path}: ${e.message}`)
        state.docs[path] = { version: '', hash: sha(text) } // do not retry every round; an edit retries
      }
    }
    // documents gone from HKB: drop the page unless it was edited here
    for (const path of Object.keys(state.docs)) {
      if (remote.has(path)) continue
      const rel = `${MIRROR}/${path}`
      const text = await readText(abs(rel))
      if (text !== null && sha(text) === state.docs[path].hash && state.docs[path].version) { await fs.rm(abs(rel), { force: true }); changed(rel) }
      if (text === null || state.docs[path].version) delete state.docs[path]
    }
    if (pull.length) {
      const got = await api.fetch(pull, [])
      for (const d of got.docs) {
        const rel = `${MIRROR}/${d.path}`
        // the page may have been saved while HKB answered: never write over an edit not sent yet
        const now = await readText(abs(rel))
        const st = state.docs[d.path]
        const expected = conflicted.get(d.path) ?? st?.hash
        if (now !== null && st && sha(now) !== expected) continue
        // Notidian's own frontmatter (icon, page id of comments) stays; HKB owns the text
        const local = now !== null && now.startsWith('---') ? (matter(now).data as Record<string, unknown>) : {}
        const text = Object.keys(local).length ? matter.stringify(d.body, local) : d.body
        await writeAtomic(abs(rel), text)
        state.docs[d.path] = { version: d.version, hash: sha(text) }
        changed(rel)
        n.pulled++
      }
    }
  }

  async function syncTasks(ix: Index, state: State, n: { pulled: number; pushed: number; conflicts: number }) {
    const remote = new Map(ix.tasks.map((t) => [String(t.id), t.version]))
    const schemaFile = abs(`${TASKS}/schema.json`)
    // local rows by task id (from frontmatter, so a renamed row file still maps)
    const rows = new Map<string, { file: string; text: string; data: Record<string, unknown>; body: string }>()
    const fresh: { file: string; text: string; data: Record<string, unknown>; body: string }[] = []
    // a row's task comes from the mirror's own record of which file holds it, not from the editable `HKB #`
    // cell: clearing or changing that cell must not create a second task or point the row at another one
    const byFile = new Map(Object.entries(state.tasks).map(([id, st]) => [st.file, id]))
    const names = await fs.readdir(abs(TASKS)).catch(() => [] as string[])
    const scanned = new Set(names)
    const found: { id: string | null; row: { file: string; text: string; data: Record<string, unknown>; body: string } }[] = []
    for (const name of names) {
      if (!name.endsWith('.md') || name.startsWith('.') || name.startsWith('_')) continue
      const file = `${TASKS}/${name}`
      const text = (await readText(abs(file))) ?? ''
      const parsed = matter(text)
      const row = { file, text, data: parsed.data as Record<string, unknown>, body: parsed.content }
      const cell = parsed.data['hkb_id']
      found.push({ id: byFile.get(file) ?? (cell === undefined || cell === null || cell === '' ? null : String(cell)), row })
    }
    const known = new Set(found.map((f) => (byFile.has(f.row.file) ? f.id : null)))
    for (const { id, row } of found) {
      // a row file the mirror does not know (renamed, or copied in Notidian) keeps its cell's task only when
      // no known file holds that task already; a copy becomes a new task
      if (id === null || (!byFile.has(row.file) && known.has(id)) || rows.has(id)) fresh.push(row)
      else rows.set(id, row)
    }
    const pull = new Set<string>()
    /** Write HKB's task into its row. `before` is the row text the round started from. */
    const write = async (t: HkbTask, file: string, before?: string) => {
      let now = await readText(abs(file))
      if (before !== undefined && now === null) {
        // renamed while HKB answered (a title given to a `row-…` row renames its file): never bring the old name
        // back, which would leave a second row and a second task; write into the renamed file, or wait
        const moved = await findMoved(file)
        if (!moved) {
          // a task just created keeps its record, so the next round does not create it again
          state.tasks[String(t.id)] ??= { version: t.version, hash: '', file, values: rowValues(t), body: t.body }
          return false
        }
        file = moved
        now = await readText(abs(file))
        if (now === null) return false
      }
      // Notidian's own keys (page id of comments, icon, columns the owner added) stay; HKB owns its fields
      const parsed = now !== null ? matter(now) : null
      const local = (parsed?.data ?? {}) as Record<string, unknown>
      const values = rowValues(t)
      if (before === undefined || now === null || now === before) {
        const text = rowText({ ...local, ...values }, t.body)
        await writeAtomic(abs(file), text)
        state.tasks[String(t.id)] = { version: t.version, hash: sha(text), file, values, body: t.body }
        changed(file)
        return true
      }
      // the row was edited while HKB answered: lay that edit (what differs from `before`) over HKB's task, and
      // leave the row marked as edited so the next round sends just that edit, against HKB's new values
      const old = matter(before)
      const delta: Record<string, unknown> = {}
      for (const [k, v] of Object.entries(local)) if (k !== 'hkb_id' && !same(v, old.data[k])) delta[k] = v
      let bodyEdited = parsed!.content !== old.content
      // HKB's body counts as changed only if it differs from the round's base beyond the newline gray-matter adds
      if (bodyEdited && t.body.trim() !== old.content.trim()) {
        // the body changed on both sides: HKB's body stays, the Notidian body is kept as a conflict copy
        await keepTaskCopy(t.id, parsed!.content)
        bodyEdited = false
      }
      const text = rowText({ ...local, ...values, ...delta }, bodyEdited ? parsed!.content : t.body)
      await writeAtomic(abs(file), text)
      state.tasks[String(t.id)] = { version: t.version, hash: '', file, values, body: t.body }
      changed(file)
      return false
    }
    const keepTaskCopy = async (id: number, body: string) => {
      const rel = `${CONFLICTS}/task-${id}-${stamp()}.md`
      await writeAtomic(abs(rel), `# Task ${id}: nội dung sửa trên Notidian (HKB đã đổi cùng lúc)\n\n${body}`)
      changed(rel)
      n.conflicts++
    }
    /** The file a row moved to during this round. Only a `row-…` row is renamed by the app (its first title names
     *  it), so a missing row of another name was deleted. The new file appeared after the scan, has a title and no
     *  `hkb_id`, and there is exactly one: a blank row just added (`row-…`) or a row there at the scan never is. */
    const findMoved = async (missing: string): Promise<string | null> => {
      if (!/^row-/.test(missing.slice(TASKS.length + 1))) return null
      const held = new Set(Object.values(state.tasks).map((st) => st.file))
      const found: string[] = []
      for (const name of await fs.readdir(abs(TASKS)).catch(() => [] as string[])) {
        const file = `${TASKS}/${name}`
        if (!name.endsWith('.md') || name.startsWith('.') || name.startsWith('_') || name.startsWith('row-') || scanned.has(name) || held.has(file)) continue
        const data = matter((await readText(abs(file))) ?? '').data
        const cell = data['hkb_id']
        if ((cell === undefined || cell === null || cell === '') && String(data['title'] ?? '').trim()) found.push(file)
      }
      return found.length === 1 ? found[0] : null
    }
    for (const [id, version] of remote) {
      const st = state.tasks[id]
      const row = rows.get(id)
      if (!st || !row) { pull.add(id); continue }
      if (sha(row.text) === st.hash) { st.file = row.file; if (st.version !== version) pull.add(id); continue }
      // edited in Notidian
      const changes = rowChanges(row.data, st.values)
      const bodyEdited = row.body !== st.body && row.body.trim() !== st.body.trim()
      if (bodyEdited) changes['body'] = row.body
      if (!Object.keys(changes).length) {
        st.file = row.file
        if (same(row.data['hkb_id'], Number(id))) { st.hash = sha(row.text); continue }
        // only the `HKB #` cell changed: put the task's number back, on the row as it is now (it may have been
        // edited since the scan: that edit goes out next round)
        const current = await readText(abs(row.file))
        if (current === null) continue
        const m = matter(current)
        const text = rowText({ ...m.data, hkb_id: Number(id) }, m.content)
        await writeAtomic(abs(row.file), text)
        if (current !== row.text) { st.hash = ''; changed(row.file); continue }
        st.hash = sha(text)
        changed(row.file)
        continue
      }
      try {
        let r = await api.saveTask(Number(id), changes, bodyEdited ? st.version : null)
        if (r.conflict) {
          const now = (await api.fetch([], [Number(id)])).tasks[0]
          if (now && now.body === st.body) r = await api.saveTask(Number(id), changes, now.version)
          else {
            const rel = `${CONFLICTS}/task-${id}-${stamp()}.md`
            await writeAtomic(abs(rel), `# Task ${id}: nội dung sửa trên Notidian (HKB đã đổi cùng lúc)\n\n${row.body}`)
            changed(rel)
            n.conflicts++
            delete changes['body']
            r = Object.keys(changes).length ? await api.saveTask(Number(id), changes, null) : { task: now }
          }
        }
        if (r.task) await write(r.task, row.file, row.text)
        n.pushed++
      } catch (e) {
        if (!(e instanceof Refused)) throw e
        log(`không ghi được task ${id}: ${e.message}`)
        pull.add(id) // HKB refused (bad value…): show HKB's values again
      }
    }
    for (const row of fresh) {
      const changes = rowChanges(row.data, {})
      if (!changes['title'] && !row.body.trim()) continue // an empty row just added: wait for a title
      if (row.body.trim()) changes['body'] = row.body
      try {
        const r = await api.saveTask(null, changes, null)
        if (r.task) {
          remote.set(String(r.task.id), r.task.version) // created this round: the cleanup below must keep it
          // write() keeps an edit made meanwhile; the state records the file, so it never becomes a second task
          await write(r.task, row.file, row.text)
          n.pushed++
        }
      } catch (e) {
        if (!(e instanceof Refused)) throw e
        log(`không tạo được task từ ${row.file}: ${e.message}`)
      }
    }
    // tasks gone from HKB (or now sensitive): drop the row unless it was edited here
    for (const id of Object.keys(state.tasks)) {
      if (remote.has(id)) continue
      const row = rows.get(id)
      if (row && sha(row.text) === state.tasks[id].hash) { await fs.rm(abs(row.file), { force: true }); changed(row.file) }
      delete state.tasks[id]
    }
    if (pull.size) {
      const ids = [...pull].map(Number)
      for (let i = 0; i < ids.length; i += 500) {
        const got = await api.fetch([], ids.slice(i, i + 500))
        for (const t of got.tasks) {
          const row = rows.get(String(t.id))
          const file = row?.file ?? state.tasks[String(t.id)]?.file ?? `${TASKS}/task-${t.id}.md`
          if (await write(t, file, row?.text)) n.pulled++
        }
      }
    }
    // the schema: our columns with HKB's current option lists; other settings the owner chose stay
    const categories = new Set<string>()
    for (const st of Object.values(state.tasks)) for (const c of (st.values['categories'] as string[] | undefined) ?? []) categories.add(c)
    const wanted = tasksSchema(ix, [...categories].sort()) as { columns: { id: string }[] }
    const current = await readText(schemaFile).then((t) => (t ? JSON.parse(t) as Record<string, unknown> : null)).catch(() => null)
    if (!current) {
      await writeAtomic(schemaFile, JSON.stringify(wanted, null, 2))
    } else {
      const cols = (current['columns'] as { id: string; options?: string[] }[] | undefined) ?? []
      let dirty = false
      for (const w of wanted.columns as { id: string; options?: string[] }[]) {
        const c = cols.find((x) => x.id === w.id)
        if (!c) { cols.push(w); dirty = true } else if (w.options) {
          const merged = [...new Set([...w.options, ...(c.options ?? [])])]
          if (JSON.stringify(c.options) !== JSON.stringify(merged)) { c.options = merged; dirty = true }
        }
      }
      if (dirty) await writeAtomic(schemaFile, JSON.stringify({ ...current, columns: cols }, null, 2))
    }
  }

  async function round() {
    const n = { pulled: 0, pushed: 0, conflicts: 0 }
    const ix = await api.index()
    const state = await loadState()
    try {
      await syncDocs(ix, state, n)
      await syncTasks(ix, state, n)
    } finally {
      await saveState(state)
    }
    if (n.pulled || n.pushed || n.conflicts) log(`lấy ${n.pulled}, ghi ${n.pushed}, xung đột ${n.conflicts}`)
    return n
  }

  return {
    sync() {
      // one round at a time; a call while one runs waits for it
      if (!running) running = round().finally(() => { running = null })
      return running
    },
    start(pollMs) {
      const tick = () => {
        this.sync().catch((e) => log(`lỗi đồng bộ: ${(e as Error).message}`)).finally(() => {
          if (timer !== null) timer = setTimeout(tick, pollMs)
        })
      }
      timer = setTimeout(tick, 0)
    },
    stop() {
      if (timer) clearTimeout(timer)
      timer = null
    }
  }
}

