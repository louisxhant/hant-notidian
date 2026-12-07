import { promises as fs } from 'fs'
import { join } from 'path'
import matter from 'gray-matter'
import { safeJoin } from './workspace'
import { readDatabase, createDatabase, addRow, isDatabase, initialValue, type Column, type ColumnType, type Database, type Schema } from './databases'
import { newColumnId } from './dbquery'

/* ---------------------------------------------------------------- templates for a new database */

export interface DbTemplate { id: string; label: string; columns: Column[] }

export const DB_TEMPLATES: DbTemplate[] = [
  { id: 'blank', label: 'Trống', columns: [{ id: 'title', name: 'Tên', type: 'text' }] },
  {
    id: 'tasks', label: 'Công việc',
    columns: [
      { id: 'title', name: 'Tên', type: 'text' },
      { id: 'status', name: 'Trạng thái', type: 'select', options: ['Chưa bắt đầu', 'Đang làm', 'Xong'], default: 'Chưa bắt đầu' },
      { id: 'priority', name: 'Ưu tiên', type: 'select', options: ['Thấp', 'Vừa', 'Cao'], default: 'Vừa' },
      { id: 'due', name: 'Hạn', type: 'date' },
      { id: 'done', name: 'Hoàn thành', type: 'checkbox' }
    ]
  },
  {
    id: 'meeting', label: 'Biên bản họp',
    columns: [
      { id: 'title', name: 'Chủ đề', type: 'text' },
      { id: 'date', name: 'Ngày họp', type: 'date' },
      { id: 'attendees', name: 'Người tham dự', type: 'text' },
      { id: 'status', name: 'Trạng thái', type: 'select', options: ['Sắp họp', 'Đã họp', 'Đã gửi biên bản'], default: 'Sắp họp' }
    ]
  },
  {
    id: 'books', label: 'Đọc sách',
    columns: [
      { id: 'title', name: 'Tên sách', type: 'text' },
      { id: 'author', name: 'Tác giả', type: 'text' },
      { id: 'status', name: 'Trạng thái', type: 'select', options: ['Muốn đọc', 'Đang đọc', 'Đã đọc'], default: 'Muốn đọc' },
      { id: 'rating', name: 'Đánh giá (1-5)', type: 'number' },
      { id: 'finished', name: 'Ngày đọc xong', type: 'date' }
    ]
  }
]

/* ---------------------------------------------------------------- CSV */

/** RFC 4180: quoted fields may hold commas, quotes ("") and line breaks. A leading BOM is ignored. */
export function parseCsv(text: string): string[][] {
  const src = text.replace(/^﻿/, '')
  const rows: string[][] = []
  let row: string[] = []
  let cell = ''
  let quoted = false
  for (let i = 0; i < src.length; i++) {
    const ch = src[i]
    if (quoted) {
      if (ch === '"') { if (src[i + 1] === '"') { cell += '"'; i++ } else quoted = false } else cell += ch
    } else if (ch === '"' && cell === '') quoted = true
    else if (ch === ',') { row.push(cell); cell = '' }
    else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && src[i + 1] === '\n') i++
      row.push(cell); cell = ''
      rows.push(row); row = []
    } else cell += ch
  }
  if (cell !== '' || row.length || src.endsWith('""')) { row.push(cell); rows.push(row) }
  // blank lines are noise, except in a one-column table where they are rows with an empty cell
  const filled = (r: string[]) => r.length > 1 || r[0] !== ''
  const start = rows.findIndex(filled)
  if (start < 0) return []
  const table = rows.slice(start)
  return table[0].length === 1 ? table : table.filter(filled)
}

const csvCell = (v: unknown): string => {
  const t = v === undefined || v === null ? '' : typeof v === 'boolean' ? String(v) : String(v)
  return /[",\r\n]/.test(t) || /^\s|\s$/.test(t) ? `"${t.replace(/"/g, '""')}"` : t
}

/** UTF-8 with BOM so Excel shows Vietnamese correctly; one line per row, header = column names. */
export function toCsv(db: Pick<Database, 'schema' | 'rows'>): string {
  const cols = db.schema.columns
  const lines = [cols.map((c) => csvCell(c.name)).join(',')]
  for (const r of db.rows) lines.push(cols.map((c) => csvCell(r.values[c.id])).join(','))
  return '﻿' + lines.join('\r\n') + '\r\n'
}

const ISO = /^\d{4}-\d{2}-\d{2}$/
export const isRealDate = (v: string) => ISO.test(v) && !Number.isNaN(Date.parse(`${v}T00:00:00Z`)) && new Date(`${v}T00:00:00Z`).toISOString().slice(0, 10) === v

/** Guess a column type from its values: all numbers, all ISO dates, all true/false, else text. */
export function guessType(values: string[]): ColumnType {
  const v = values.map((x) => x.trim()).filter(Boolean)
  if (!v.length) return 'text'
  if (v.every((x) => /^(true|false)$/i.test(x))) return 'checkbox'
  if (v.every((x) => x !== '' && !Number.isNaN(Number(x)))) return 'number'
  if (v.every(isRealDate)) return 'date'
  return 'text'
}

/** Columns and typed rows from CSV text: the first line is the header. */
export function csvToTable(text: string): { columns: Column[]; rows: Record<string, unknown>[] } {
  const [head, ...body] = parseCsv(text)
  if (!head || !head.some((h) => h.trim())) throw new Error('Tệp CSV trống hoặc thiếu dòng tiêu đề')
  const ids: string[] = []
  const columns: Column[] = head.map((h, i) => {
    const name = h.trim() || `Cột ${i + 1}`
    const id = newColumnId(name, ids)
    ids.push(id)
    return { id, name, type: guessType(body.map((r) => r[i] ?? '')) }
  })
  const rows = body.map((r) => {
    const o: Record<string, unknown> = {}
    columns.forEach((c, i) => {
      const raw = r[i] ?? ''
      const t = raw.trim()
      o[c.id] = c.type === 'checkbox' ? /^true$/i.test(t) : c.type === 'number' ? (t === '' ? '' : Number(t)) : c.type === 'text' ? raw : t
    })
    return o
  })
  return { columns, rows }
}

/** A new database named `name` made from CSV; every CSV line becomes one row file. */
export async function createDatabaseFromCsv(root: string, name: string, text: string): Promise<{ path: string; rows: number }> {
  const { columns, rows } = csvToTable(text)
  const path = await createDatabase(root, { name, columns })
  for (const r of rows) await addRow(root, path, undefined, r)
  return { path, rows: rows.length }
}

/** Add CSV rows to an existing database: columns are matched by name, unknown CSV columns are skipped. */
export async function importCsvRows(root: string, rel: string, text: string): Promise<{ rows: number; skipped: string[] }> {
  const db = await readDatabase(root, rel)
  const [head, ...body] = parseCsv(text)
  if (!head) throw new Error('Tệp CSV trống')
  const fold = (s: string) => s.trim().toLowerCase()
  const map = head.map((h) => db.schema.columns.find((c) => fold(c.name) === fold(h)))
  const skipped = head.filter((_, i) => !map[i])
  // two columns (or two headers) with one name cannot be told apart: refuse before writing anything
  const twice = head.find((h, i) => map[i] && (db.schema.columns.filter((c) => fold(c.name) === fold(h)).length > 1 || map.indexOf(map[i]) !== i))
  if (twice !== undefined) throw new Error(`Không nhập được: tên cột “${twice.trim()}” bị trùng. Đổi tên để mỗi cột một tên.`)
  let n = 0
  for (const r of body) {
    const values: Record<string, unknown> = {}
    map.forEach((c, i) => {
      if (!c) return
      const t = (r[i] ?? '').trim()
      if (c.type === 'checkbox') values[c.id] = /^true$/i.test(t)
      else if (c.type === 'number') values[c.id] = t === '' || Number.isNaN(Number(t)) ? '' : Number(t)
      else if (c.type === 'select') values[c.id] = c.options?.includes(t) ? t : ''
      else values[c.id] = c.type === 'text' ? (r[i] ?? '') : t
    })
    await addRow(root, rel, undefined, values)
    n++
  }
  return { rows: n, skipped }
}

/* ---------------------------------------------------------------- data check */

export interface Issue { row: string; column: string; problem: string }

/**
 * Look for values that cannot be right, e.g. after a file was edited outside the app:
 * text in a number column, a bad date, a select option that is not in the list, a missing key.
 */
export function validateRows(db: Pick<Database, 'schema' | 'rows'>): Issue[] {
  const out: Issue[] = []
  for (const r of db.rows) {
    for (const c of db.schema.columns) {
      const v = r.values[c.id]
      const empty = v === undefined || v === null || v === ''
      if (v === undefined) { out.push({ row: r.id, column: c.name, problem: 'thiếu khoá trong file' }); continue }
      if (empty) continue
      if (c.type === 'number' && (typeof v !== 'number' || Number.isNaN(v))) out.push({ row: r.id, column: c.name, problem: `“${String(v)}” không phải số` })
      else if (c.type === 'checkbox' && typeof v !== 'boolean') out.push({ row: r.id, column: c.name, problem: `“${String(v)}” không phải true/false` })
      else if (c.type === 'date' && !isRealDate(v instanceof Date ? v.toISOString().slice(0, 10) : String(v))) out.push({ row: r.id, column: c.name, problem: `“${String(v)}” không phải ngày YYYY-MM-DD` })
      else if (c.type === 'select' && !c.options?.includes(String(v))) out.push({ row: r.id, column: c.name, problem: `“${String(v)}” không có trong danh sách lựa chọn` })
    }
  }
  return out
}

/* ---------------------------------------------------------------- row templates (_templates/) */

const dir = (root: string, rel: string) => join(safeJoin(root, rel), '_templates')
const tplName = (n: string) => {
  const t = n.trim().replace(/\.md$/, '').replace(/[\\/:*?"<>|]/g, '-')
  if (!t || t.startsWith('.')) throw new Error('Tên mẫu không hợp lệ')
  return t
}

export async function listRowTemplates(root: string, rel: string): Promise<string[]> {
  try {
    return (await fs.readdir(dir(root, rel))).filter((f) => f.endsWith('.md')).map((f) => f.replace(/\.md$/, '')).sort((a, b) => a.localeCompare(b, 'vi'))
  } catch {
    return []
  }
}

/** Save a template: from an existing row (its values and body) or, without one, from the column defaults. */
export async function saveRowTemplate(root: string, rel: string, name: string, fromRow?: string): Promise<string[]> {
  if (!(await isDatabase(root, rel))) throw new Error('Không phải database')
  const n = tplName(name)
  const db = await readDatabase(root, rel)
  let data: Record<string, unknown> = {}
  let body = ''
  if (fromRow) {
    if (!/^[A-Za-z0-9_-]+$/.test(fromRow)) throw new Error('Mã dòng không hợp lệ')
    const p = matter(await fs.readFile(join(safeJoin(root, rel), `${fromRow}.md`), 'utf8'))
    data = p.data
    body = p.content
  } else for (const c of db.schema.columns) if (c.default) data[c.id] = initialValue(c)
  await fs.mkdir(dir(root, rel), { recursive: true })
  await fs.writeFile(join(dir(root, rel), `${n}.md`), matter.stringify(body, data), 'utf8')
  return listRowTemplates(root, rel)
}

export async function deleteRowTemplate(root: string, rel: string, name: string): Promise<string[]> {
  await fs.rm(join(dir(root, rel), `${tplName(name)}.md`), { force: true })
  return listRowTemplates(root, rel)
}

export type { Schema }
