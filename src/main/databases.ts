import { promises as fs } from 'fs'
import { join, relative } from 'path'
import matter from 'gray-matter'
import { safeJoin } from './workspace'
import { moveToTrash } from './trash'
import { cleanOptionColors } from './optionColors'

export type ColumnType = 'text' | 'number' | 'checkbox' | 'select' | 'date'

export interface Column {
  id: string // also the frontmatter key in every row file
  name: string
  type: ColumnType
  options?: string[] // for select; their order is the business order used for sorting
  optionColors?: Record<string, string> // option -> colour name (see optionColors.ts); gray/none is the default
  hidden?: boolean // hidden from the table, data stays in the files
  default?: string // value of a new row (text form; checkbox: 'true')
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
}

export interface Row {
  id: string // file name without .md
  values: Record<string, unknown>
}

export interface Database {
  path: string // folder relative to workspace root
  schema: Schema
  rows: Row[]
}

const SCHEMA = 'schema.json'
const exists = (p: string) => fs.access(p).then(() => true, () => false)
const COLUMN_TYPES: ColumnType[] = ['text', 'number', 'checkbox', 'select', 'date']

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

export async function createDatabase(root: string, schema: Schema): Promise<string> {
  validateSchema(schema)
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

export async function readDatabase(root: string, rel: string): Promise<Database> {
  const dir = safeJoin(root, rel)
  const schema = await readSchema(root, rel)
  const files = (await fs.readdir(dir)).filter((f) => f.endsWith('.md'))
  const rows: Row[] = []
  for (const f of files) {
    const parsed = matter(await fs.readFile(join(dir, f), 'utf8'))
    const values = Object.fromEntries(Object.entries(parsed.data).map(([k, v]) => [k, v instanceof Date ? v.toISOString().slice(0, 10) : v]))
    rows.push({ id: f.replace(/\.md$/, ''), values })
  }
  rows.sort((a, b) => a.id.localeCompare(b.id))
  return { path: relative(root, dir).split('\\').join('/'), schema, rows }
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

/** Starting value of a cell: the column's default, or empty. */
export function initialValue(c: Column): unknown {
  const d = c.default ?? ''
  if (c.type === 'checkbox') return d === 'true'
  if (c.type === 'number') return d === '' || Number.isNaN(Number(d)) ? '' : Number(d)
  if (c.type === 'select') return c.options?.includes(d) ? d : ''
  return d
}

const TEMPLATES = '_templates'

/**
 * New row file. `template` is the name of a file in _templates/: its frontmatter and body are the
 * starting point (columns it leaves out get their default value). Without one, the schema's
 * defaultTemplate is used when set.
 */
export async function addRow(root: string, rel: string, template?: string, extra: Record<string, unknown> = {}): Promise<Row> {
  const schema = await readSchema(root, rel) // not the rows: CSV import calls this once per line
  const id = `row-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`
  const values: Record<string, unknown> = {}
  for (const c of schema.columns) values[c.id] = initialValue(c)
  let body = ''
  const tpl = template ?? schema.defaultTemplate
  if (tpl) {
    const name = tpl.replace(/\.md$/, '')
    if (!name || /[\\/]/.test(name) || name.startsWith('.')) throw new Error('Tên mẫu không hợp lệ')
    const parsed = matter(await fs.readFile(join(safeJoin(root, rel), TEMPLATES, `${name}.md`), 'utf8'))
    Object.assign(values, parsed.data)
    body = parsed.content
  }
  Object.assign(values, extra)
  await writeAtomic(rowFile(root, rel, id), matter.stringify(body, values))
  return { id, values }
}

/** Change one cell; keeps the row's other properties and its page body. */
export async function updateCell(root: string, rel: string, id: string, columnId: string, value: unknown, naming: 'title' | 'id' = 'id'): Promise<string> {
  const db = await readDatabase(root, rel)
  const col = db.schema.columns.find((c) => c.id === columnId)
  if (!col) throw new Error(`Không có cột ${columnId}`)
  let v = value
  if (col.type === 'number') v = value === '' || value === null ? '' : Number(value)
  if (col.type === 'number' && v !== '' && Number.isNaN(v)) throw new Error('Giá trị phải là số')
  if (col.type === 'checkbox') v = Boolean(value)
  if (col.type === 'select' && value !== '' && !col.options?.includes(String(value))) throw new Error('Lựa chọn không có trong danh sách')
  const file = rowFile(root, rel, id)
  const parsed = matter(await fs.readFile(file, 'utf8'))
  parsed.data[columnId] = v
  await writeAtomic(file, matter.stringify(parsed.content, parsed.data))
  // "title" naming: a row still called row-xxxx takes its name from the first text column once that has a value
  const first = db.schema.columns.find((c) => c.type === 'text')
  if (naming === 'title' && first?.id === columnId && /^row-/.test(id) && typeof v === 'string' && v.trim()) {
    const base = folderName(v).replace(/^\.+/, '').replace(/[. ]+$/, '').slice(0, 80)
    let name = base || id
    for (let i = 2; name !== id && (await exists(rowFile(root, rel, name))); i++) name = `${base} ${i}`
    if (name !== id) {
      await fs.rename(file, rowFile(root, rel, name))
      return name
    }
  }
  return id
}

/** Rows are moved to .workspace/trash (restorable) instead of being deleted. */
export async function deleteRow(root: string, rel: string, id: string): Promise<void> {
  rowFile(root, rel, id) // validates the id
  await moveToTrash(root, `${rel}/${id}.md`)
}

/**
 * Replace the columns of a database. The name stays (it is the folder name).
 * Existing row files are never rewritten: values of a removed column stay in
 * the files, so re-adding a column with the same id brings its data back.
 */
export async function updateSchema(root: string, rel: string, columns: Column[]): Promise<Schema> {
  const db = await readDatabase(root, rel)
  const next: Schema = { ...db.schema, columns }
  validateSchema(next)
  for (const c of columns) {
    if (!c.name.trim()) throw new Error('Tên cột không được để trống')
    if (c.type === 'select') {
      // renaming an option in the editor keeps its colour only when the text is unchanged
      c.options = [...new Set((c.options ?? []).map((o) => o.trim()).filter(Boolean))]
      const colors = cleanOptionColors(c.optionColors, c.options)
      if (colors) c.optionColors = colors
      else delete c.optionColors
    } else {
      delete c.options
      delete c.optionColors
    }
  }
  await writeAtomic(join(safeJoin(root, rel), SCHEMA), JSON.stringify(next, null, 2) + '\n')
  return next
}

/** Name, description, default view, display and default row template (not the columns). */
export async function updateSettings(root: string, rel: string, patch: Partial<Pick<Schema, 'description' | 'defaultView' | 'display' | 'defaultTemplate'>>): Promise<Schema> {
  const db = await readDatabase(root, rel)
  const next: Schema = { ...db.schema }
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
  await writeAtomic(join(safeJoin(root, rel), SCHEMA), JSON.stringify(next, null, 2) + '\n')
  return next
}

/**
 * Rename the frontmatter key of a column in the schema AND in every row file (the only operation that
 * rewrites all rows: with OneDrive open on two machines it can create conflict copies).
 */
export async function renameColumnKey(root: string, rel: string, oldId: string, newId: string): Promise<{ rows: number }> {
  const db = await readDatabase(root, rel)
  if (!db.schema.columns.some((c) => c.id === oldId)) throw new Error(`Không có cột ${oldId}`)
  if (!/^[A-Za-z0-9_]+$/.test(newId)) throw new Error(`Khoá không hợp lệ: ${newId}`)
  if (newId !== oldId && db.schema.columns.some((c) => c.id === newId)) throw new Error(`Đã có cột dùng khoá ${newId}`)
  if (newId === oldId) return { rows: 0 }
  // a removed column leaves its values in the rows: renaming onto that key would drop one of the two
  // saved row templates carry the same keys as the rows
  const tplDir = join(safeJoin(root, rel), TEMPLATES)
  const tplFiles = (await fs.readdir(tplDir).catch(() => [] as string[])).filter((f) => f.endsWith('.md'))
  const files = [...db.rows.map((r) => rowFile(root, rel, r.id)), ...tplFiles.map((f) => join(tplDir, f))]
  const parsed = await Promise.all(files.map(async (file) => ({ file, ...matter(await fs.readFile(file, 'utf8')) })))
  const affected = parsed.filter((p) => oldId in p.data)
  // a removed column leaves its values behind: renaming onto that key would drop one of the two
  const clash = affected.filter((p) => newId in p.data).length
  if (clash) throw new Error(`Không đổi được: ${clash} tệp dòng/mẫu vẫn còn dữ liệu ở khoá ${newId} (của cột đã xoá)`)
  for (const p of affected) {
    const data: Record<string, unknown> = {}
    for (const [k, v] of Object.entries(p.data)) data[k === oldId ? newId : k] = v // keeps key order
    await writeAtomic(p.file, matter.stringify(p.content, data))
  }
  const n = affected.filter((p) => !p.file.startsWith(tplDir)).length
  const columns = db.schema.columns.map((c) => (c.id === oldId ? { ...c, id: newId } : c))
  await writeAtomic(join(safeJoin(root, rel), SCHEMA), JSON.stringify({ ...db.schema, columns }, null, 2) + '\n')
  return { rows: n }
}

/** The whole database folder goes to .workspace/trash and can be restored for 30 days. */
export async function deleteDatabase(root: string, rel: string): Promise<void> {
  if (!(await isDatabase(root, rel))) throw new Error('Không phải database')
  await moveToTrash(root, rel)
}
