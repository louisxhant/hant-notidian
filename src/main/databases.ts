import { promises as fs } from 'fs'
import { join, relative } from 'path'
import { userInfo } from 'os'
import matter from 'gray-matter'
import { safeJoin } from './workspace'
import { moveToTrash } from './trash'
import { cleanOptionColors } from './optionColors'
import { keepCreatedTime } from './rowtimes'
import { cloudScan } from './cloudfiles'
import { cleanQuery, type ViewQuery } from './dbquery'
import { parseFormula, evaluateFormula, formatValue, renameFormulaProps, FormulaError, type FValue, type FormulaNode } from './formula'
import {
  COLUMN_TYPES, STATUS_DEFAULT, STATUS_GROUPS, AGGREGATES, asList, coerceValue, formulaValue, aggregate, dependsOnRollup, propByName, rollupBlockedMessage, hasOptions, isComputed, isReadOnly, isList, optionsOf,
  type ColumnType, type StatusGroup, type Aggregate
} from './proptypes'

export type { ColumnType } from './proptypes'

export interface Column {
  id: string // also the frontmatter key in every row file
  name: string
  type: ColumnType
  options?: string[] // for select / multi_select / status; their order is the business order used for sorting
  optionColors?: Record<string, string> // option -> colour name (see optionColors.ts); gray/none is the default
  statusGroups?: Record<string, StatusGroup> // status: option -> to-do / in progress / done
  hidden?: boolean // hidden from the table / board / inline view, data stays in the files
  hiddenInPage?: boolean // hidden from the property list of a row page; absent: same as `hidden` (databases made before the two flags)
  default?: string // value of a new row (text form; checkbox: 'true'; lists: comma separated)
  idPrefix?: string // id: shown as PREFIX-12
  formula?: string // formula: expression over the other properties of the row (see formula.ts)
  relation?: { database: string } // relation: folder of the linked database; the value is a list of its row ids
  rollup?: { relation: string; property: string; aggregate: Aggregate } // rollup: relation column id, property id in the linked database
  button?: { label: string; property: string; value: string } // button: sets `property` of the row to `value`
  icon?: string // emoji shown before the name in headers and row pages
}

export type DbView = 'table' | 'kanban' | 'calendar'

export interface Schema {
  name: string
  columns: Column[]
  description?: string
  defaultView?: DbView
  display?: 'page' | 'inline'
  defaultTemplate?: string // name of a row template in _templates/
  icon?: string // emoji shown in the sidebar and the database header
  /** Sorts and filters a view opens with until the user changes them (saved with the database, so every machine sees them). */
  viewDefaults?: Partial<Record<DbView, ViewQuery>>
}

export interface Row {
  id: string // file name without .md
  values: Record<string, unknown>
  /** The page icon of the row (frontmatter `icon`), shown before its title in lists. */
  icon?: string
  /** The file is only in the cloud (OneDrive Files On-Demand): its values are not read until the row is opened. */
  cloudOnly?: boolean
}

export interface Database {
  path: string // folder relative to workspace root
  schema: Schema
  rows: Row[]
  /** Rows (id and title) of every database a relation column points to, keyed by its folder. */
  relations?: Record<string, { id: string; title: string }[]>
}

const SCHEMA = 'schema.json'
const exists = (p: string) => fs.access(p).then(() => true, () => false)
/**
 * Front matter of a file. gray-matter caches by text and hands back the same data object for equal
 * texts (two rows with identical content), so changing it would leak into the other file: passing
 * options skips that cache.
 */
export const parseMd = (text: string) => matter(text, {})

/** OS user name, stored by created_by / last_edited_by. */
export function currentUser(): string {
  try { return userInfo().username } catch { return '' }
}

/** Title of a row: its first text column, else the file name. */
export function rowTitle(schema: Schema, r: Row): string {
  const c = schema.columns.find((x) => x.type === 'text')
  return (c && String(r.values[c.id] ?? '').trim()) || r.id
}

function validateSchema(s: Schema): void {
  if (!s.name.trim()) throw new Error('Database cần có tên')
  const ids = new Set<string>()
  for (const c of s.columns) {
    if (!/^[A-Za-z0-9_]+$/.test(c.id)) throw new Error(`Mã cột không hợp lệ: ${c.id}`)
    if (ids.has(c.id)) throw new Error(`Trùng mã cột: ${c.id}`)
    if (!COLUMN_TYPES.includes(c.type)) throw new Error(`Kiểu cột không hợp lệ: ${c.type}`)
    ids.add(c.id)
  }
}

/** Folder names are used as paths, so keep them filesystem-safe. */
function folderName(name: string): string {
  return name.trim().replace(/[\\/:*?"<>|]/g, '-')
}

export async function isDatabase(root: string, rel: string): Promise<boolean> {
  try {
    await fs.access(join(safeJoin(root, rel), SCHEMA))
    return true
  } catch {
    return false
  }
}

export async function listDatabases(root: string, dir = ''): Promise<{ path: string; name: string }[]> {
  const out: { path: string; name: string }[] = []
  const entries = await fs.readdir(join(root, dir), { withFileTypes: true })
  for (const e of entries) {
    if (!e.isDirectory() || e.name.startsWith('.') || e.name === 'assets') continue
    const rel = dir ? `${dir}/${e.name}` : e.name
    if (await isDatabase(root, rel)) out.push({ path: rel, name: e.name })
    else out.push(...(await listDatabases(root, rel)))
  }
  return out
}

export async function createDatabase(root: string, input: Schema): Promise<string> {
  validateSchema(input)
  const schema: Schema = { ...input, columns: await normalizeColumns(root, input.columns) }
  const rel = folderName(schema.name)
  const dir = safeJoin(root, rel)
  if (await isDatabase(root, rel)) throw new Error('Database đã tồn tại')
  await fs.mkdir(dir, { recursive: true })
  await writeAtomic(join(dir, SCHEMA), JSON.stringify(schema, null, 2) + '\n')
  return rel
}

async function readSchema(root: string, rel: string): Promise<Schema> {
  return JSON.parse(await fs.readFile(join(safeJoin(root, rel), SCHEMA), 'utf8')) as Schema
}

/**
 * The schema and every row. `compute`: 'full' also works out relation titles, rollups and formulas,
 * 'formulas' only formulas (used for a linked database, so two databases linking each other do not loop),
 * 'raw' only what is in the files (plus time stamps taken from the file when the row has none).
 */
export async function readDatabase(root: string, rel: string, compute: 'full' | 'formulas' | 'raw' = 'full'): Promise<Database> {
  const dir = safeJoin(root, rel)
  const schema = await readSchema(root, rel)
  const types = new Map(schema.columns.map((c) => [c.id, c.type]))
  const timeCols = schema.columns.filter((c) => c.type === 'created_time' || c.type === 'last_edited_time')
  const files = (await fs.readdir(dir)).filter((f) => f.endsWith('.md'))
  const rows: Row[] = []
  const cloud = cloudScan(dir, false)
  for (const f of files) {
    // a cloud-only row is listed by its file name; reading it would make OneDrive download it
    // (its times still come from the file's stat, which downloads nothing)
    const cloudOnly = await cloud.isCloudOnly(join(dir, f))
    const parsed = cloudOnly ? { data: {} as Record<string, unknown> } : parseMd(await fs.readFile(join(dir, f), 'utf8'))
    const values = Object.fromEntries(Object.entries(parsed.data).map(([k, v]) => {
      const t = types.get(k)
      return [k, v instanceof Date ? (t === 'created_time' || t === 'last_edited_time' ? v.toISOString() : v.toISOString().slice(0, 10)) : v]
    }))
    for (const c of schema.columns) if (isComputed(c)) delete values[c.id]
    if (timeCols.some((c) => !values[c.id])) {
      // rows made before the column existed: the file's own times stand in
      const st = await fs.stat(join(dir, f))
      for (const c of timeCols) {
        if (values[c.id]) continue
        const ms = c.type === 'created_time' ? st.birthtimeMs || st.mtimeMs : st.mtimeMs
        values[c.id] = new Date(ms).toISOString()
      }
    }
    const icon = typeof parsed.data['icon'] === 'string' && parsed.data['icon'].trim() && !types.has('icon') ? parsed.data['icon'].trim() : undefined
    rows.push(cloudOnly ? { id: f.replace(/\.md$/, ''), values, cloudOnly } : icon ? { id: f.replace(/\.md$/, ''), values, icon } : { id: f.replace(/\.md$/, ''), values })
  }
  rows.sort((a, b) => a.id.localeCompare(b.id))
  const db: Database = { path: relative(root, dir).split('\\').join('/'), schema, rows }
  if (compute !== 'raw') await computeDerived(root, db, compute === 'full')
  return db
}

/** Relation titles, rollups and formulas, put into the rows in memory (never written to the files). */
async function computeDerived(root: string, db: Database, deep: boolean): Promise<void> {
  const cols = db.schema.columns
  const linked = new Map<string, Database | null>()
  const target = async (path: string | undefined): Promise<Database | null> => {
    if (!path) return null
    if (!linked.has(path)) linked.set(path, await readDatabase(root, path, 'formulas').catch(() => null))
    return linked.get(path)!
  }
  const titles: Record<string, Record<string, string>> = {}
  if (deep) {
    db.relations = {}
    for (const c of cols) {
      if (c.type !== 'relation' || !c.relation?.database) continue
      const t = await target(c.relation.database)
      if (!t) continue
      const list = t.rows.map((r) => ({ id: r.id, title: rowTitle(t.schema, r) }))
      db.relations[c.relation.database] = list
      titles[c.id] = Object.fromEntries(list.map((x) => [x.id, x.title]))
    }
    for (const c of cols) {
      if (c.type !== 'rollup') continue
      const relCol = cols.find((x) => x.id === c.rollup?.relation && x.type === 'relation')
      const t = await target(relCol?.relation?.database)
      const prop = t?.schema.columns.find((x) => x.id === c.rollup?.property)
      // the linked database is read without its rollups: a value built on one would come out wrong
      const blocked = !!t && !!prop && dependsOnRollup(t.schema.columns, prop)
      for (const r of db.rows) {
        if (r.cloudOnly) continue // not read yet: nothing to sum up
        if (blocked) { r.values[c.id] = `⚠ ${rollupBlockedMessage(prop!.name)}`; continue }
        if (!relCol || !t || !prop) { r.values[c.id] = ''; continue }
        const related = asList(r.values[relCol.id]).map((id) => t.rows.find((x) => x.id === id)).filter((x): x is Row => !!x)
        const vals = related.map((x) => (prop.type === 'relation' ? asList(x.values[prop.id]) : x.values[prop.id]))
        r.values[c.id] = aggregate(c.rollup!.aggregate, vals, related.length)
      }
    }
  }
  const formulas = cols.filter((c) => c.type === 'formula')
  if (!formulas.length) return
  const parsed = new Map<string, FormulaNode | Error>(formulas.map((c) => {
    try { return [c.id, parseFormula(c.formula ?? '')] as const } catch (e) { return [c.id, e as Error] as const }
  }))
  const byName = (n: string) => propByName(cols, n)
  const plain = (v: FValue): unknown => (v === null ? '' : v instanceof Date ? formatValue(v) : v)
  for (const r of db.rows) {
    if (r.cloudOnly) continue
    const done = new Map<string, FValue>()
    const busy = new Set<string>()
    const get = (c: Column): FValue => {
      if (c.type !== 'formula') return formulaValue(c, r.values[c.id], titles[c.id])
      if (done.has(c.id)) return done.get(c.id)!
      if (busy.has(c.id)) throw new FormulaError('Công thức tham chiếu vòng')
      const node = parsed.get(c.id)!
      if (node instanceof Error) throw node
      busy.add(c.id)
      try {
        const v = evaluateFormula(node, {
          prop: (n) => {
            const col = byName(n)
            if (!col) throw new FormulaError(`Không có thuộc tính “${n}”`)
            return get(col)
          }
        })
        done.set(c.id, v)
        return v
      } finally { busy.delete(c.id) }
    }
    for (const c of formulas) {
      try { r.values[c.id] = plain(get(c)) } catch (e) { r.values[c.id] = `⚠ ${(e as Error).message}` }
    }
  }
}

async function writeAtomic(file: string, text: string): Promise<void> {
  const tmp = `${file}.${process.pid}.tmp`
  await fs.writeFile(tmp, text, 'utf8')
  await fs.rename(tmp, file)
}

function rowFile(root: string, rel: string, id: string): string {
  // any name that is safe as one file name (titles may hold Vietnamese letters and spaces)
  if (!id || id.length > 120 || id !== id.trim() || /[\/:*?"<>|\x00-\x1f]/.test(id) || id.startsWith('.') || /[. ]$/.test(id)) throw new Error('Mã dòng không hợp lệ')
  return join(safeJoin(root, rel), `${id}.md`)
}

/** Starting value of a cell (undefined: the column is not stored or is filled in by the app). */
export function initialValue(c: Column): unknown {
  const d = c.default ?? ''
  switch (c.type) {
    case 'checkbox': return d === 'true'
    case 'number': return d === '' || Number.isNaN(Number(d)) ? '' : Number(d)
    case 'select': return c.options?.includes(d) ? d : ''
    case 'status': return optionsOf(c).includes(d) ? d : optionsOf(c)[0] ?? ''
    case 'multi_select': return asList(d).filter((o) => optionsOf(c).includes(o))
    case 'person': return asList(d)
    case 'files':
    case 'relation': return []
    case 'text':
    case 'date':
    case 'url':
    case 'email':
    case 'phone':
    case 'place': return d
    default: return undefined
  }
}

const TEMPLATES = '_templates'

/** Highest id number in use for an id column, so a new row gets the next one. */
async function maxId(root: string, rel: string, c: Column): Promise<number> {
  const db = await readDatabase(root, rel, 'raw')
  return db.rows.reduce((m, r) => { const n = Number(r.values[c.id]); return r.values[c.id] !== '' && Number.isFinite(n) && n > m ? n : m }, 0)
}

/** Values the app keeps up to date on every write of a row. */
export function touchRow(cols: Column[], data: Record<string, unknown>, now = new Date().toISOString(), who = currentUser()): void {
  for (const c of cols) {
    if (c.type === 'last_edited_time') data[c.id] = now
    if (c.type === 'last_edited_by') data[c.id] = who
  }
}

/** Read a row file, apply `patch`, refresh last-edited values and write it back (body kept). */
async function writeRow(root: string, rel: string, id: string, schema: Schema, patch: Record<string, unknown>, touched = true): Promise<void> {
  const file = rowFile(root, rel, id)
  const parsed = parseMd(await fs.readFile(file, 'utf8'))
  Object.assign(parsed.data, patch)
  for (const c of schema.columns) if (isComputed(c)) delete parsed.data[c.id]
  await keepCreatedTime(file, schema.columns, parsed.data)
  if (touched) touchRow(schema.columns, parsed.data)
  await writeAtomic(file, matter.stringify(parsed.content, parsed.data))
}

/**
 * New row file. `template` is the name of a file in _templates/: its frontmatter and body are the
 * starting point (columns it leaves out get their default value). Without one, the schema's
 * defaultTemplate is used when set.
 */
export async function addRow(root: string, rel: string, template?: string, extra: Record<string, unknown> = {}): Promise<Row> {
  return (await addRows(root, rel, [extra], template))[0]
}

/**
 * One operation at a time per database folder for what hands out id numbers (adding rows, numbering
 * rows of a new id column): two overlapping "+ Dòng mới" would otherwise read the same highest id.
 */
const idLocks = new Map<string, Promise<unknown>>()
function withIdLock<T>(root: string, rel: string, fn: () => Promise<T>): Promise<T> {
  const key = safeJoin(root, rel).toLowerCase()
  const run = (idLocks.get(key) ?? Promise.resolve()).then(fn, fn)
  const tail = run.catch(() => undefined)
  idLocks.set(key, tail)
  void tail.then(() => { if (idLocks.get(key) === tail) idLocks.delete(key) })
  return run
}

/** Several new rows at once (CSV import): the schema, the template and the id counters are read once. */
export function addRows(root: string, rel: string, list: Record<string, unknown>[], template?: string): Promise<Row[]> {
  return withIdLock(root, rel, () => addRowsNow(root, rel, list, template))
}

async function addRowsNow(root: string, rel: string, list: Record<string, unknown>[], template?: string): Promise<Row[]> {
  const schema = await readSchema(root, rel) // the rows only when an id column needs the highest number
  const next = new Map<string, number>()
  for (const c of schema.columns) if (c.type === 'id') next.set(c.id, (await maxId(root, rel, c)) + 1)
  let tplData: Record<string, unknown> = {}
  let body = ''
  const tpl = template ?? schema.defaultTemplate
  if (tpl) {
    const name = tpl.replace(/\.md$/, '')
    if (!name || /[\\/]/.test(name) || name.startsWith('.')) throw new Error('Tên mẫu không hợp lệ')
    const parsed = parseMd(await fs.readFile(join(safeJoin(root, rel), TEMPLATES, `${name}.md`), 'utf8'))
    tplData = parsed.data
    body = parsed.content
  }
  const out: Row[] = []
  for (const extra of list) {
    const id = `row-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`
    const values: Record<string, unknown> = {}
    for (const c of schema.columns) {
      const v = initialValue(c)
      if (v !== undefined) values[c.id] = v
    }
    Object.assign(values, structuredClone(tplData), extra)
    // the app's own values win over a template or the caller (a template saved from a row carries its id)
    const now = new Date().toISOString()
    for (const c of schema.columns) {
      if (isComputed(c)) delete values[c.id]
      else if (c.type === 'id') { values[c.id] = next.get(c.id)!; next.set(c.id, next.get(c.id)! + 1) }
      else if (c.type === 'created_time' || c.type === 'last_edited_time') values[c.id] = now
      else if (c.type === 'created_by' || c.type === 'last_edited_by') values[c.id] = currentUser()
    }
    await writeAtomic(rowFile(root, rel, id), matter.stringify(body, values))
    out.push({ id, values })
  }
  return out
}

/** Change one cell; keeps the row's other properties and its page body. */
export async function updateCell(root: string, rel: string, id: string, columnId: string, value: unknown, naming: 'title' | 'id' = 'id'): Promise<string> {
  const db = await readDatabase(root, rel, 'raw')
  const col = db.schema.columns.find((c) => c.id === columnId)
  if (!col) throw new Error(`Không có cột ${columnId}`)
  if (isReadOnly(col)) throw new Error(`Cột “${col.name}” chỉ đọc`)
  const v = coerceValue(col, value)
  if (col.type === 'relation' && (v as string[]).length) {
    const target = col.relation?.database
    if (!target || !(await isDatabase(root, target))) throw new Error('Cột liên kết chưa chọn database')
    const ids = new Set((await readDatabase(root, target, 'raw')).rows.map((r) => r.id))
    const bad = (v as string[]).find((x) => !ids.has(x))
    if (bad) throw new Error(`Không có dòng “${bad}” trong database ${target}`)
  }
  const file = rowFile(root, rel, id)
  await writeRow(root, rel, id, db.schema, { [columnId]: v })
  // "title" naming: a row still called row-xxxx takes its name from the first text column once that has a value
  const first = db.schema.columns.find((c) => c.type === 'text')
  if (naming === 'title' && first?.id === columnId && /^row-/.test(id) && typeof v === 'string' && v.trim()) {
    const base = folderName(v).replace(/^\.+/, '').replace(/[. ]+$/, '').slice(0, 80)
    let name = base || id
    for (let i = 2; name !== id && (await exists(rowFile(root, rel, name))); i++) name = `${base} ${i}`
    if (name !== id) {
      await fs.rename(file, rowFile(root, rel, name))
      await renameRelationRefs(root, db.path, id, name)
      return name
    }
  }
  return id
}

/** A row file was renamed: relation values that point at it (in any database) follow. */
async function renameRelationRefs(root: string, rel: string, from: string, to: string): Promise<void> {
  for (const d of await listDatabases(root)) {
    const schema = await readSchema(root, d.path).catch(() => null)
    const cols = schema?.columns.filter((c) => c.type === 'relation' && c.relation?.database === rel) ?? []
    if (!cols.length) continue
    const dir = safeJoin(root, d.path)
    const tplDir = join(dir, TEMPLATES)
    // row files and saved row templates (a new row copies a template's links)
    const files = [
      ...(await fs.readdir(dir)).filter((x) => x.endsWith('.md')).map((x) => join(dir, x)),
      ...(await fs.readdir(tplDir).catch(() => [] as string[])).filter((x) => x.endsWith('.md')).map((x) => join(tplDir, x))
    ]
    // cloud-only files are not downloaded for this: their links keep the old row id (a known limitation)
    const cloud = cloudScan(dir)
    for (const file of files) {
      if (await cloud.isCloudOnly(file)) continue
      const parsed = parseMd(await fs.readFile(file, 'utf8'))
      let changed = false
      for (const c of cols) {
        const list = asList(parsed.data[c.id])
        if (!list.includes(from)) continue
        parsed.data[c.id] = list.map((x) => (x === from ? to : x))
        changed = true
      }
      if (!changed) continue
      if (!file.startsWith(tplDir)) await keepCreatedTime(file, schema!.columns, parsed.data)
      await writeAtomic(file, matter.stringify(parsed.content, parsed.data))
    }
  }
}

/** Press a button property: set the property it names on this row to its value. Returns the row id (it can change). */
export async function pressButton(root: string, rel: string, id: string, columnId: string, naming: 'title' | 'id' = 'id'): Promise<string> {
  const schema = await readSchema(root, rel)
  const col = schema.columns.find((c) => c.id === columnId)
  if (col?.type !== 'button' || !col.button) throw new Error('Nút chưa được cài đặt')
  const target = schema.columns.find((c) => c.id === col.button!.property)
  if (!target) throw new Error('Nút trỏ tới cột không còn tồn tại')
  const raw = col.button.value.trim()
  let v: unknown = col.button.value
  if (target.type === 'date' && /^@?(today|hôm nay)$/i.test(raw)) {
    const d = new Date()
    v = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
  }
  if (target.type === 'checkbox' && /^@?toggle$/i.test(raw)) {
    const row = (await readDatabase(root, rel, 'raw')).rows.find((r) => r.id === id)
    v = !row?.values[target.id]
  }
  return updateCell(root, rel, id, target.id, v, naming)
}

/** Rows are moved to .workspace/trash (restorable) instead of being deleted. */
export async function deleteRow(root: string, rel: string, id: string): Promise<void> {
  rowFile(root, rel, id) // validates the id
  await moveToTrash(root, `${rel}/${id}.md`)
}

/** Clean the per-type settings of columns and check that they make sense; returns the columns to save. */
async function normalizeColumns(root: string, columns: Column[], self?: string): Promise<Column[]> {
  const out = columns.map((c) => structuredClone(c))
  for (const c of out) {
    if (!c.name.trim()) throw new Error('Tên cột không được để trống')
    if (typeof c.icon === 'string' && c.icon.trim()) {
      if ([...c.icon.trim()].length > 8) throw new Error('Icon quá dài')
      c.icon = c.icon.trim()
    } else delete c.icon
    if (hasOptions(c)) {
      if (c.type === 'status' && !(c.options ?? []).some((o) => o.trim())) {
        c.options = [...STATUS_DEFAULT.options]
        c.statusGroups = { ...STATUS_DEFAULT.statusGroups, ...(c.statusGroups ?? {}) }
        c.optionColors = { ...STATUS_DEFAULT.optionColors, ...(c.optionColors ?? {}) }
      }
      // renaming an option in the editor keeps its colour only when the text is unchanged
      c.options = [...new Set((c.options ?? []).map((o) => o.trim()).filter(Boolean))]
      const colors = cleanOptionColors(c.optionColors, c.options)
      if (colors) c.optionColors = colors
      else delete c.optionColors
    } else {
      delete c.options
      delete c.optionColors
    }
    if (c.type === 'status') {
      const groups = STATUS_GROUPS.map(([g]) => g)
      c.statusGroups = Object.fromEntries(c.options!.map((o) => [o, groups.includes(c.statusGroups?.[o] as StatusGroup) ? c.statusGroups![o] : 'todo']))
    } else delete c.statusGroups
    if (c.type === 'id') {
      const p = (c.idPrefix ?? '').trim().replace(/[^\p{L}\p{N}_]/gu, '').slice(0, 12)
      if (p) c.idPrefix = p
      else delete c.idPrefix
    } else delete c.idPrefix
    if (c.type === 'formula') {
      try { parseFormula(c.formula ?? '') } catch (e) { throw new Error(`Công thức của cột “${c.name}”: ${(e as Error).message}`) }
    } else delete c.formula
    if (c.type === 'relation') {
      const db = c.relation?.database
      if (!db || !(await isDatabase(root, db))) throw new Error(`Chọn database để liên kết cho cột “${c.name}”`)
      c.relation = { database: db }
    } else delete c.relation
    if (c.type === 'rollup') {
      const r = c.rollup
      const relCol = out.find((x) => x.id === r?.relation && x.type === 'relation')
      if (!r || !relCol || !r.property) throw new Error(`Cột “${c.name}”: chọn cột liên kết và thuộc tính để tổng hợp`)
      // a self-relation reads the columns being saved; another database its schema on disk
      const targetCols = relCol.relation?.database === self ? out : relCol.relation?.database && (await readSchema(root, relCol.relation.database).then((s) => s.columns, () => null))
      const tp = targetCols && targetCols.find((x) => x.id === r.property)
      if (targetCols && tp && dependsOnRollup(targetCols, tp)) throw new Error(`Cột “${c.name}”: ${rollupBlockedMessage(tp.name)}`)
      c.rollup = { relation: r.relation, property: r.property, aggregate: AGGREGATES.some(([a]) => a === r.aggregate) ? r.aggregate : 'show_original' }
    } else delete c.rollup
    if (c.type === 'button') {
      const b = c.button
      const t = out.find((x) => x.id === b?.property)
      if (!b || !t || isReadOnly(t)) throw new Error(`Nút “${c.name}”: chọn một cột có thể sửa để đặt giá trị`)
      c.button = { label: b.label?.trim() || c.name, property: b.property, value: b.value ?? '' }
    } else delete c.button
    if (isReadOnly(c) || c.type === 'relation' || c.type === 'files') delete c.default
    else if (isList(c) && c.default !== undefined) {
      const d = asList(c.default).join(', ')
      if (d) c.default = d
      else delete c.default
    }
  }
  return out
}

/** Rows without a number in a (new) id column get the next ones, in file-name order. */
async function fillIds(root: string, rel: string, schema: Schema): Promise<void> {
  const db = await readDatabase(root, rel, 'raw')
  const isNum = (v: unknown) => v !== undefined && v !== null && v !== '' && Number.isFinite(Number(v))
  for (const c of schema.columns.filter((x) => x.type === 'id')) {
    let n = db.rows.reduce((m, r) => (isNum(r.values[c.id]) ? Math.max(m, Number(r.values[c.id])) : m), 0)
    // cloud-only rows are left alone (numbering them would download every one); they get no number
    for (const r of db.rows) if (!r.cloudOnly && !isNum(r.values[c.id])) await writeRow(root, rel, r.id, schema, { [c.id]: ++n }, false)
  }
}

/**
 * Replace the columns of a database. The name stays (it is the folder name).
 * Existing row files are not rewritten (except to number the rows of a new id column): values of a
 * removed column stay in the files, so re-adding a column with the same id brings its data back.
 */
export async function updateSchema(root: string, rel: string, columns: Column[]): Promise<Schema> {
  const db = await readDatabase(root, rel, 'raw')
  const next: Schema = { ...db.schema, columns }
  validateSchema(next)
  // formulas name properties: a renamed column keeps the formulas that use it working
  const renames = new Map<string, string>()
  for (const c of columns) {
    const old = db.schema.columns.find((o) => o.id === c.id)
    if (old && old.name.trim() !== c.name.trim() && c.name.trim()) renames.set(old.name.trim(), c.name.trim())
  }
  const renamed = renames.size ? columns.map((c) => (c.type === 'formula' && c.formula ? { ...c, formula: renameFormulaProps(c.formula, renames) } : c)) : columns
  next.columns = await normalizeColumns(root, renamed, db.path)
  await writeAtomic(join(safeJoin(root, rel), SCHEMA), JSON.stringify(next, null, 2) + '\n')
  if (next.columns.some((c) => c.type === 'id' && !db.schema.columns.some((o) => o.id === c.id && o.type === 'id'))) await withIdLock(root, rel, () => fillIds(root, rel, next))
  return next
}

/** Name, description, default view, display and default row template (not the columns). */
export async function updateSettings(root: string, rel: string, patch: Partial<Pick<Schema, 'description' | 'defaultView' | 'display' | 'defaultTemplate' | 'viewDefaults'>>): Promise<Schema> {
  const next: Schema = { ...(await readSchema(root, rel)) }
  if (patch.description !== undefined) next.description = patch.description.trim() || undefined
  if (patch.defaultView !== undefined) {
    if (!['table', 'kanban', 'calendar'].includes(patch.defaultView)) throw new Error('View mặc định không hợp lệ')
    next.defaultView = patch.defaultView
  }
  if (patch.display !== undefined) {
    if (!['page', 'inline'].includes(patch.display)) throw new Error('Kiểu hiển thị không hợp lệ')
    next.display = patch.display
  }
  if (patch.defaultTemplate !== undefined) next.defaultTemplate = patch.defaultTemplate || undefined
  if (patch.viewDefaults !== undefined) {
    // only well-formed sorts and filters on existing columns; a view with neither has no default
    const out: Partial<Record<DbView, ViewQuery>> = {}
    for (const v of ['table', 'kanban', 'calendar'] as const) {
      const q = cleanQuery(patch.viewDefaults?.[v], next.columns)
      if (q.sorts.length || q.filters.length) out[v] = q
    }
    next.viewDefaults = Object.keys(out).length ? out : undefined
  }
  await writeAtomic(join(safeJoin(root, rel), SCHEMA), JSON.stringify(next, null, 2) + '\n')
  return next
}

/**
 * Rename the frontmatter key of a column in the schema AND in every row file (the only operation that
 * rewrites all rows: with OneDrive open on two machines it can create conflict copies).
 */
export async function renameColumnKey(root: string, rel: string, oldId: string, newId: string): Promise<{ rows: number }> {
  const db = await readDatabase(root, rel, 'raw')
  if (!db.schema.columns.some((c) => c.id === oldId)) throw new Error(`Không có cột ${oldId}`)
  if (!/^[A-Za-z0-9_]+$/.test(newId)) throw new Error(`Khoá không hợp lệ: ${newId}`)
  if (newId !== oldId && db.schema.columns.some((c) => c.id === newId)) throw new Error(`Đã có cột dùng khoá ${newId}`)
  if (newId === oldId) return { rows: 0 }
  // saved row templates carry the same keys as the rows
  const tplDir = join(safeJoin(root, rel), TEMPLATES)
  const tplFiles = (await fs.readdir(tplDir).catch(() => [] as string[])).filter((f) => f.endsWith('.md'))
  const files = [...db.rows.map((r) => rowFile(root, rel, r.id)), ...tplFiles.map((f) => join(tplDir, f))]
  const parsed = await Promise.all(files.map(async (file) => ({ file, ...parseMd(await fs.readFile(file, 'utf8')) })))
  const affected = parsed.filter((p) => oldId in p.data)
  // a removed column leaves its values behind: renaming onto that key would drop one of the two
  const clash = affected.filter((p) => newId in p.data).length
  if (clash) throw new Error(`Không đổi được: ${clash} tệp dòng/mẫu vẫn còn dữ liệu ở khoá ${newId} (của cột đã xoá)`)
  // rollups and buttons of this database name columns by id; a rollup over a relation to this same
  // database also names one of its properties
  const selfRel = new Set(db.schema.columns.filter((c) => c.type === 'relation' && c.relation?.database === db.path).map((c) => c.id))
  const columns = db.schema.columns.map((c) => {
    const x: Column = c.id === oldId ? { ...c, id: newId } : { ...c }
    if (x.rollup && selfRel.has(x.rollup.relation) && x.rollup.property === oldId) x.rollup = { ...x.rollup, property: newId }
    if (x.rollup?.relation === oldId) x.rollup = { ...x.rollup, relation: newId }
    if (x.button?.property === oldId) x.button = { ...x.button, property: newId }
    return x
  })
  for (const p of affected) {
    const data: Record<string, unknown> = {}
    for (const [k, v] of Object.entries(p.data)) data[k === oldId ? newId : k] = v // keeps key order
    if (!p.file.startsWith(tplDir)) await keepCreatedTime(p.file, columns, data)
    await writeAtomic(p.file, matter.stringify(p.content, data))
  }
  const n = affected.filter((p) => !p.file.startsWith(tplDir)).length
  await writeAtomic(join(safeJoin(root, rel), SCHEMA), JSON.stringify({ ...db.schema, columns }, null, 2) + '\n')
  // rollups in other databases that read this column through a relation
  for (const d of await listDatabases(root)) {
    if (d.path === db.path) continue
    const s = await readSchema(root, d.path).catch(() => null)
    if (!s) continue
    const relCols = new Set(s.columns.filter((c) => c.type === 'relation' && c.relation?.database === db.path).map((c) => c.id))
    let changed = false
    for (const c of s.columns) {
      if (c.rollup && relCols.has(c.rollup.relation) && c.rollup.property === oldId) { c.rollup = { ...c.rollup, property: newId }; changed = true }
    }
    if (changed) await writeAtomic(join(safeJoin(root, d.path), SCHEMA), JSON.stringify(s, null, 2) + '\n')
  }
  return { rows: n }
}

/** The whole database folder goes to .workspace/trash and can be restored for 30 days. */
export async function deleteDatabase(root: string, rel: string): Promise<void> {
  if (!(await isDatabase(root, rel))) throw new Error('Không phải database')
  await moveToTrash(root, rel)
}
