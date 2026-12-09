/**
 * Property (column) types of a database and how their values are checked, stored and shown.
 * Pure functions: used by the main process (files) and by the renderer (cells, filters).
 */
import type { Column } from './databases'
import { formatValue, formulaRefs, toDate, type FValue } from './formula'

export type ColumnType =
  | 'text' | 'number' | 'checkbox' | 'select' | 'date'
  | 'multi_select' | 'status' | 'person' | 'files' | 'url' | 'email' | 'phone' | 'place'
  | 'id' | 'created_time' | 'last_edited_time' | 'created_by' | 'last_edited_by'
  | 'formula' | 'relation' | 'rollup' | 'button'

export const COLUMN_TYPES: ColumnType[] = [
  'text', 'number', 'checkbox', 'select', 'multi_select', 'status', 'date', 'person', 'files', 'url', 'email', 'phone', 'place',
  'id', 'created_time', 'last_edited_time', 'created_by', 'last_edited_by', 'formula', 'relation', 'rollup', 'button'
]

/** Worked out when the database is read; never written to a row file. */
export const COMPUTED_TYPES: ColumnType[] = ['formula', 'rollup', 'button']
/** Set by the app (on creation / on every write), never by the user. */
export const AUTO_TYPES: ColumnType[] = ['id', 'created_time', 'last_edited_time', 'created_by', 'last_edited_by']
/** Values that are a list of strings in the frontmatter. */
export const LIST_TYPES: ColumnType[] = ['multi_select', 'person', 'files', 'relation']
/** Types with a fixed list of options (and option colours). */
export const OPTION_TYPES: ColumnType[] = ['select', 'multi_select', 'status']

export const isComputed = (c: Pick<Column, 'type'>) => COMPUTED_TYPES.includes(c.type)
export const isReadOnly = (c: Pick<Column, 'type'>) => COMPUTED_TYPES.includes(c.type) || AUTO_TYPES.includes(c.type)
export const isList = (c: Pick<Column, 'type'>) => LIST_TYPES.includes(c.type)
export const hasOptions = (c: Pick<Column, 'type'>) => OPTION_TYPES.includes(c.type)

export type StatusGroup = 'todo' | 'in_progress' | 'done'
export const STATUS_GROUPS: [StatusGroup, string][] = [['todo', 'Cần làm'], ['in_progress', 'Đang tiến hành'], ['done', 'Hoàn tất']]
export const STATUS_DEFAULT: Required<Pick<Column, 'options' | 'statusGroups' | 'optionColors'>> = {
  options: ['Chưa bắt đầu', 'Đang làm', 'Xong'],
  statusGroups: { 'Chưa bắt đầu': 'todo', 'Đang làm': 'in_progress', Xong: 'done' },
  optionColors: { 'Đang làm': 'blue', Xong: 'green' }
}

/** Options of a select / multi-select / status column (a status column without any gets the defaults). */
export function optionsOf(c: Column): string[] {
  if (c.type === 'status' && !c.options?.length) return STATUS_DEFAULT.options
  return c.options ?? []
}

/** The to-do / in progress / done group of a status option (unknown options count as to-do). */
export function statusGroupOf(c: Column, option: string): StatusGroup {
  const g = c.statusGroups?.[option] ?? (c.options?.length ? undefined : STATUS_DEFAULT.statusGroups[option])
  return g ?? 'todo'
}

export type Aggregate = 'count' | 'count_values' | 'sum' | 'avg' | 'min' | 'max' | 'show_original'
export const AGGREGATES: [Aggregate, string][] = [
  ['show_original', 'Hiện giá trị gốc'], ['count', 'Đếm số dòng'], ['count_values', 'Đếm giá trị'],
  ['sum', 'Tổng'], ['avg', 'Trung bình'], ['min', 'Nhỏ nhất'], ['max', 'Lớn nhất']
]

/* ---------------------------------------------------------------- loose checks */

export const isEmail = (v: string) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v)
export const isUrl = (v: string) => /^[a-z][a-z0-9+.-]*:\/\/\S+$/i.test(v) || /^(www\.)?[^\s/:@]+\.[a-z]{2,}(\/\S*)?$/i.test(v) || /^localhost(:\d+)?(\/\S*)?$/i.test(v)
export const isPhone = (v: string) => /^\+?[0-9 ().\-/]{3,30}$/.test(v) && (v.match(/\d/g) ?? []).length >= 3
const isWebLink = (v: string) => /^https?:\/\//i.test(v)

/** A file entry: an http(s) link or a path relative to the workspace (no "..", not absolute). */
export function normalizeFile(v: string): string {
  const t = v.trim()
  if (isWebLink(t)) return t
  const p = t.replace(/\\/g, '/').replace(/^\.\//, '')
  if (/^[a-z]:/i.test(p) || p.startsWith('/') || p.split('/').includes('..')) throw new Error(`“${t}” phải là liên kết http(s) hoặc đường dẫn trong workspace`)
  return p
}

/** List value from an array or a comma-separated text; empty items dropped, duplicates removed. */
export function asList(v: unknown): string[] {
  const raw = Array.isArray(v) ? v.map((x) => (x === null || x === undefined ? '' : String(x))) : v === undefined || v === null || v === '' ? [] : String(v).split(',')
  return [...new Set(raw.map((x) => x.trim()).filter(Boolean))]
}

/**
 * The value to store for what the user typed / picked, or an error. Read-only types refuse.
 * Relations are only checked for shape here (the ids are checked against the target database by the caller).
 */
export function coerceValue(col: Column, value: unknown): unknown {
  const text = value === undefined || value === null ? '' : String(value)
  switch (col.type) {
    case 'number': {
      if (text.trim() === '') return ''
      const n = typeof value === 'number' ? value : Number(text.trim())
      if (Number.isNaN(n)) throw new Error('Giá trị phải là số')
      return n
    }
    case 'checkbox': return typeof value === 'string' ? /^(true|1|x|✓|có|yes)$/i.test(value.trim()) : Boolean(value)
    case 'select':
    case 'status':
      if (text === '') return ''
      if (!optionsOf(col).includes(text)) throw new Error('Lựa chọn không có trong danh sách')
      return text
    case 'multi_select': {
      const list = asList(value)
      const bad = list.find((o) => !optionsOf(col).includes(o))
      if (bad !== undefined) throw new Error(`Lựa chọn “${bad}” không có trong danh sách`)
      return list
    }
    case 'person':
    case 'relation': return asList(value)
    case 'files': return asList(value).map(normalizeFile)
    case 'url':
      if (text.trim() && !isUrl(text.trim())) throw new Error('Địa chỉ web không hợp lệ')
      return text.trim()
    case 'email':
      if (text.trim() && !isEmail(text.trim())) throw new Error('Email không hợp lệ')
      return text.trim()
    case 'phone':
      if (text.trim() && !isPhone(text.trim())) throw new Error('Số điện thoại không hợp lệ')
      return text.trim()
    case 'text':
    case 'place':
    case 'date':
      return text
    default:
      throw new Error('Thuộc tính này chỉ đọc')
  }
}

/** Like coerceValue for imported data: a value that does not fit becomes empty instead of failing. */
export function coerceLoose(col: Column, value: unknown): unknown {
  if (col.type === 'multi_select') return asList(value).filter((o) => optionsOf(col).includes(o))
  if (col.type === 'files') return asList(value).flatMap((f) => { try { return [normalizeFile(f)] } catch { return [] } })
  try { return coerceValue(col, value) } catch { return isList(col) ? [] : '' }
}

/* ---------------------------------------------------------------- display */

const two = (n: number) => String(n).padStart(2, '0')

/** "2026-12-09 14:05" in local time from an ISO time stamp (empty if not a time). */
export function formatDateTime(v: unknown): string {
  if (v === undefined || v === null || v === '') return ''
  const d = v instanceof Date ? v : new Date(String(v))
  if (Number.isNaN(d.getTime())) return String(v)
  return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())} ${two(d.getHours())}:${two(d.getMinutes())}`
}

export const formatId = (c: Column, v: unknown): string => (v === undefined || v === null || v === '' ? '' : c.idPrefix ? `${c.idPrefix}-${v}` : String(v))

/** Titles of linked rows: database folder -> row id -> title (row ids are unique only within one database). */
export type RelationTitles = Record<string, Record<string, string>>

export function titleMaps(relations: Record<string, { id: string; title: string }[]> | undefined): RelationTitles {
  return Object.fromEntries(Object.entries(relations ?? {}).map(([db, list]) => [db, Object.fromEntries(list.map((x) => [x.id, x.title]))]))
}

/**
 * A list in one CSV cell: items joined by ", " with "\" escaping commas and backslashes inside an item,
 * so a title like "Hello, world" stays one item. splitCsvList reads it back; plain "a, b" still reads as two.
 */
export const joinCsvList = (items: string[]): string => items.map((x) => x.replace(/\\/g, '\\\\').replace(/,/g, '\\,')).join(', ')

export function splitCsvList(text: string): string[] {
  const out: string[] = []
  let cur = ''
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]
    if (ch === '\\' && (text[i + 1] === ',' || text[i + 1] === '\\')) { cur += text[++i]; continue }
    if (ch === ',') { out.push(cur); cur = ''; continue }
    cur += ch
  }
  out.push(cur)
  return [...new Set(out.map((x) => x.trim()).filter(Boolean))]
}

/**
 * Text of a cell. `titles` turns relation row ids into row titles. `csv` keeps true/false for
 * checkboxes (so an exported file imports again) where the screen shows ✓, writes numbers in full
 * and escapes commas inside list items (see joinCsvList).
 */
export function valueText(c: Column, v: unknown, opts: { titles?: RelationTitles; csv?: boolean } = {}): string {
  if (c.type === 'checkbox') return opts.csv ? String(Boolean(v)) : v ? '✓' : ''
  if (v === undefined || v === null) return ''
  const join = (items: string[]) => (opts.csv ? joinCsvList(items) : items.join(', '))
  if (c.type === 'relation') {
    const map = opts.titles?.[c.relation?.database ?? '']
    return join(asList(v).map((id) => map?.[id] ?? id))
  }
  if (Array.isArray(v)) return join(v.map((x) => (typeof x === 'boolean' ? (opts.csv ? String(x) : x ? '✓' : '') : String(x))).filter(Boolean))
  if (c.type === 'id') return formatId(c, v)
  if (c.type === 'created_time' || c.type === 'last_edited_time') return opts.csv ? String(v) : formatDateTime(v)
  if (typeof v === 'boolean') return opts.csv ? String(v) : v ? '✓' : '—'
  if (typeof v === 'number') return opts.csv ? String(v) : formatValue(v)
  return String(v)
}

/** Where a url / email / phone / place value links to (null when it is empty). */
export function linkHref(c: Column, v: unknown): string | null {
  const t = typeof v === 'string' ? v.trim() : ''
  if (!t) return null
  if (c.type === 'url') return /^[a-z][a-z0-9+.-]*:\/\//i.test(t) ? t : `https://${t}`
  if (c.type === 'email') return `mailto:${t}`
  if (c.type === 'phone') return `tel:${t.replace(/[^\d+]/g, '')}`
  if (c.type === 'place') return `https://www.openstreetmap.org/search?query=${encodeURIComponent(t)}`
  return null
}

/** A row value as the formula language sees it. */
export function formulaValue(c: Column, v: unknown, titles?: Record<string, string>): FValue {
  if (c.type === 'checkbox') return Boolean(v)
  if (v === undefined || v === null || v === '') return isList(c) ? [] : null
  if (c.type === 'relation') return asList(v).map((id) => titles?.[id] ?? id)
  if (isList(c)) return asList(v)
  if (c.type === 'number' || c.type === 'id') return typeof v === 'number' ? v : Number.isNaN(Number(v)) ? null : Number(v)
  if (c.type === 'created_time' || c.type === 'last_edited_time') return toDate(String(v))
  if (Array.isArray(v)) return v.map(String)
  if (typeof v === 'number' || typeof v === 'boolean') return v
  return String(v)
}

/** A column of `columns` by the name prop() uses (exact, then without case, then its id). */
export const propByName = (columns: Column[], n: string): Column | undefined =>
  columns.find((c) => c.name === n) ?? columns.find((c) => c.name.toLowerCase() === n.toLowerCase()) ?? columns.find((c) => c.id === n)

/**
 * A rollup reads its linked database without that database's own rollups (two databases may link each
 * other), so it cannot use a rollup, nor a formula that reads one directly or through other formulas.
 */
export function dependsOnRollup(columns: Column[], col: Column, seen = new Set<string>()): boolean {
  if (col.type === 'rollup') return true
  if (col.type !== 'formula' || seen.has(col.id)) return false
  seen.add(col.id)
  let refs: { names: string[]; dynamic: boolean }
  try { refs = formulaRefs(col.formula ?? '') } catch { return false }
  if (refs.dynamic) return columns.some((c) => c.type === 'rollup')
  return refs.names.some((n) => { const c = propByName(columns, n); return !!c && dependsOnRollup(columns, c, seen) })
}

export const rollupBlockedMessage = (name: string) => `không tổng hợp được “${name}” vì thuộc tính này dựa vào một cột tổng hợp`

/** Combine the values a rollup gathered from the related rows. */
export function aggregate(how: Aggregate, values: unknown[], rowCount: number): unknown {
  const flat = values.flatMap((v) => (Array.isArray(v) ? v : [v])).filter((v) => v !== undefined && v !== null && v !== '')
  if (how === 'count') return rowCount
  if (how === 'count_values') return flat.length
  if (how === 'show_original') return flat.map((v) => (typeof v === 'boolean' ? (v ? '✓' : '—') : String(v)))
  const nums = flat.map((v) => (typeof v === 'boolean' ? Number(v) : Number(v))).filter((n) => !Number.isNaN(n))
  if (how === 'sum') return nums.reduce((s, n) => s + n, 0)
  if (!flat.length) return ''
  if (nums.length === flat.length) {
    if (how === 'avg') return Number((nums.reduce((s, n) => s + n, 0) / nums.length).toPrecision(12))
    return how === 'min' ? Math.min(...nums) : Math.max(...nums)
  }
  if (how === 'avg') return ''
  // dates and text: ISO dates sort as text
  const s = flat.map(String).sort((a, b) => a.localeCompare(b, 'vi', { numeric: true }))
  return how === 'min' ? s[0] : s[s.length - 1]
}
