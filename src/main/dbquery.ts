import type { Column, Row } from './databases'

export type SortDir = 'asc' | 'desc'
export interface Sort { column: string; dir: SortDir }

/** Date columns are filtered by these buckets relative to today. */
export type DateGroup = 'overdue' | 'week' | 'later' | 'none'
export const DATE_GROUPS: [DateGroup, string][] = [['overdue', 'Quá hạn'], ['week', '7 ngày tới'], ['later', 'Sau đó'], ['none', 'Chưa có ngày']]

/**
 * One filter per column. select / checkbox: `values` are the chosen options ('' = empty cell,
 * 'true' / 'false' for checkbox). date: `groups`. text / number: `text` (contains).
 */
export interface Filter {
  column: string
  values?: string[]
  groups?: DateGroup[]
  text?: string
}

const isEmpty = (v: unknown) => v === undefined || v === null || v === ''
const fold = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/đ/g, 'd')
const day = (v: unknown): number => Date.parse(`${String(v).slice(0, 10)}T00:00:00Z`)

/** Today as YYYY-MM-DD on this machine's calendar (toISOString would give the UTC day). */
export function localToday(now = new Date()): string {
  const two = (n: number) => String(n).padStart(2, '0')
  return `${now.getFullYear()}-${two(now.getMonth() + 1)}-${two(now.getDate())}`
}

function cmp(a: unknown, b: unknown, col: Column): number {
  if (col.type === 'number') return Number(a) - Number(b)
  if (col.type === 'checkbox') return Number(Boolean(a)) - Number(Boolean(b))
  // select columns follow the order the options were defined in (Chưa bắt đầu < Đang làm < Xong),
  // not the alphabet; dates compare as dates
  if (col.type === 'select' && col.options) {
    const i = col.options.indexOf(String(a))
    const j = col.options.indexOf(String(b))
    if (i !== j) return (i < 0 ? 1e9 : i) - (j < 0 ? 1e9 : j)
    return 0
  }
  if (col.type === 'date') return day(a) - day(b) || 0
  return String(a).localeCompare(String(b), 'vi', { numeric: true, sensitivity: 'base' })
}

export function sortRows(rows: Row[], col: Column | undefined, dir: SortDir): Row[] {
  if (!col) return rows
  const sign = dir === 'asc' ? 1 : -1
  return [...rows].sort((x, y) => {
    const a = x.values[col.id]
    const b = y.values[col.id]
    // empty values always go last so a sort never buries real data under blanks
    if (isEmpty(a) && isEmpty(b)) return 0
    if (isEmpty(a)) return 1
    if (isEmpty(b)) return -1
    return sign * cmp(a, b, col)
  })
}

/** Click on a header: ascending, then descending, then no sort; another column starts ascending. */
export function nextSort(current: Sort | null, column: string): Sort | null {
  if (!current || current.column !== column) return { column, dir: 'asc' }
  return current.dir === 'asc' ? { column, dir: 'desc' } : null
}

export function dateGroup(v: unknown, today: string): DateGroup {
  if (isEmpty(v) || Number.isNaN(day(v))) return 'none'
  const d = day(v)
  const t = day(today)
  if (d < t) return 'overdue'
  return d - t <= 7 * 86400000 ? 'week' : 'later'
}

export function isActive(f: Filter): boolean {
  return !!(f.values?.length || f.groups?.length || (f.text ?? '') !== '')
}

export function filterRows(rows: Row[], columns: Column[], filters: Filter[], today = localToday()): Row[] {
  const active = filters.filter((f) => isActive(f) && columns.some((c) => c.id === f.column))
  if (!active.length) return rows
  return rows.filter((r) =>
    active.every((f) => {
      const col = columns.find((c) => c.id === f.column)!
      const v = r.values[f.column]
      if (col.type === 'checkbox') return !f.values?.length || f.values.includes(String(Boolean(v)))
      if (col.type === 'select') return !f.values?.length || f.values.includes(String(v ?? ''))
      if (col.type === 'date') return !f.groups?.length || f.groups.includes(dateGroup(v, today))
      return (f.text ?? '') === '' || fold(String(v ?? '')).includes(fold(f.text!))
    })
  )
}

/** How many rows carry each option of a select/checkbox column (for the filter's checkbox list). */
export function optionCounts(rows: Row[], col: Column): { value: string; label: string; count: number }[] {
  if (col.type === 'checkbox') {
    return [['true', 'Đã chọn'], ['false', 'Chưa chọn']].map(([value, label]) => ({ value, label, count: rows.filter((r) => String(Boolean(r.values[col.id])) === value).length }))
  }
  const opts = [...(col.options ?? []), ...(rows.some((r) => isEmpty(r.values[col.id])) ? [''] : [])]
  return opts.map((value) => ({ value, label: value === '' ? '(trống)' : value, count: rows.filter((r) => String(r.values[col.id] ?? '') === value).length }))
}

export function dateGroupCounts(rows: Row[], col: Column, today = localToday()): { group: DateGroup; label: string; count: number }[] {
  return DATE_GROUPS.map(([group, label]) => ({ group, label, count: rows.filter((r) => dateGroup(r.values[col.id], today) === group).length }))
}

/** Free-text search over every cell (accents and case ignored). */
export function searchRows(rows: Row[], columns: Column[], q: string): Row[] {
  const f = fold(q.trim())
  if (!f) return rows
  return rows.filter((r) => columns.some((c) => fold(String(r.values[c.id] ?? '')).includes(f)))
}

/** Rows split by a select column, in option order; rows without a value go in a last "(trống)" group. */
export function groupRows(rows: Row[], col: Column): { key: string; label: string; rows: Row[] }[] {
  const opts = col.options ?? []
  const out = opts.map((o) => ({ key: o, label: o, rows: rows.filter((r) => r.values[col.id] === o) }))
  const rest = rows.filter((r) => !opts.includes(String(r.values[col.id] ?? '')))
  if (rest.length) out.push({ key: '', label: '(trống)', rows: rest })
  return out
}

/** Column id from a display name: "Hạn chót" -> "han_chot", unique among existing ids. */
export function newColumnId(name: string, existing: string[]): string {
  const base = fold(name).replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '') || 'cot'
  let id = base
  for (let i = 2; existing.includes(id); i++) id = `${base}_${i}`
  return id
}
