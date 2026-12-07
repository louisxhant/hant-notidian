import { promises as fs } from 'fs'
import { join, relative } from 'path'
import matter from 'gray-matter'
import { safeJoin } from './workspace'
import { moveToTrash } from './trash'

export type ColumnType = 'text' | 'number' | 'checkbox' | 'select' | 'date'

export interface Column {
  id: string
  name: string
  type: ColumnType
  options?: string[] // for select
}

export interface Schema {
  name: string
  columns: Column[]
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

export async function readDatabase(root: string, rel: string): Promise<Database> {
  const dir = safeJoin(root, rel)
  const schema = JSON.parse(await fs.readFile(join(dir, SCHEMA), 'utf8')) as Schema
  const files = (await fs.readdir(dir)).filter((f) => f.endsWith('.md'))
  const rows: Row[] = []
  for (const f of files) {
    const parsed = matter(await fs.readFile(join(dir, f), 'utf8'))
    rows.push({ id: f.replace(/\.md$/, ''), values: parsed.data })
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
  if (!/^[A-Za-z0-9_-]+$/.test(id)) throw new Error('Mã dòng không hợp lệ')
  return join(safeJoin(root, rel), `${id}.md`)
}

export async function addRow(root: string, rel: string): Promise<Row> {
  const db = await readDatabase(root, rel)
  const id = `row-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`
  const values: Record<string, unknown> = {}
  for (const c of db.schema.columns) values[c.id] = c.type === 'checkbox' ? false : ''
  await writeAtomic(rowFile(root, rel, id), matter.stringify('', values))
  return { id, values }
}

/** Change one cell; keeps the row's other properties and its page body. */
export async function updateCell(root: string, rel: string, id: string, columnId: string, value: unknown): Promise<void> {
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
  const next: Schema = { name: db.schema.name, columns }
  validateSchema(next)
  for (const c of columns) {
    if (!c.name.trim()) throw new Error('Tên cột không được để trống')
    if (c.type === 'select') c.options = [...new Set((c.options ?? []).map((o) => o.trim()).filter(Boolean))]
    else delete c.options
  }
  await writeAtomic(join(safeJoin(root, rel), SCHEMA), JSON.stringify(next, null, 2) + '\n')
  return next
}
