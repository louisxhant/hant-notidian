import type { Column, Row } from './databases'
import { asList, isList, optionsOf, valueText, type RelationTitles } from './proptypes'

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

const isEmpty = (v: unknown) => v === undefined || v === null || v === '' || (Array.isArray(v) && v.length === 0)
const fold = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/đ/g, 'd')
const day = (v: unknown): number => Date.parse(`${String(v).slice(0, 10)}T00:00:00Z`)

/** Today as YYYY-MM-DD on this machine's calendar (toISOString would give the UTC day). */
export function localToday(now = new Date()): string {
  const two = (n: number) => String(n).padStart(2, '0')
  return `${now.getFullYear()}-${two(now.getMonth() + 1)}-${two(now.getDate())}`
}

/** Date columns are filtered by day buckets; created / edited times too. */
export const isDateLike = (c: Column) => c.type === 'date' || c.type === 'created_time' || c.type === 'last_edited_time'
/** Columns filtered by ticking values with counts (the others by "contains"). */
export const isOptionFilter = (c: Column) => c.type === 'select' || c.type === 'status' || c.type === 'multi_select' || c.type === 'checkbox'
/** Columns a table can be grouped by. */
export const isGroupable = (c: Column) => c.type === 'select' || c.type === 'status' || c.type === 'multi_select'

const optIndex = (col: Column, v: unknown) => {
  const i = optionsOf(col).indexOf(String(v))
  return i < 0 ? 1e9 : i
}

function cmp(a: unknown, b: unknown, col: Column): number {
  if (col.type === 'number' || col.type === 'id') return Number(a) - Number(b)
  if (col.type === 'checkbox') return Number(Boolean(a)) - Number(Boolean(b))
  // select / status columns follow the order the options were defined in (Chưa bắt đầu < Đang làm < Xong),
  // not the alphabet; a multi-select by its first option; dates compare as dates
  if (col.type === 'select' || col.type === 'status') return optIndex(col, a) - optIndex(col, b)
  if (col.type === 'multi_select') {
    const x = asList(a).map((o) => optIndex(col, o)).sort((p, q) => p - q)
    const y = asList(b).map((o) => optIndex(col, o)).sort((p, q) => p - q)
    for (let i = 0; i < Math.min(x.length, y.length); i++) if (x[i] !== y[i]) return x[i] - y[i]
    return x.length - y.length
  }
  if (col.type === 'date') return day(a) - day(b) || 0
  if (col.type === 'created_time' || col.type === 'last_edited_time') return Date.parse(String(a)) - Date.parse(String(b)) || 0
  // computed values (formula, rollup) compare as numbers when both are
  if ((typeof a === 'number' || typeof a === 'boolean') && (typeof b === 'number' || typeof b === 'boolean')) return Number(a) - Number(b)
  return valueText(col, a).localeCompare(valueText(col, b), 'vi', { numeric: true, sensitivity: 'base' })
}

export function sortRows(rows: Row[], col: Column | undefined, dir: SortDir): Row[] {
  if (!col) return rows
  return sortRowsBy(rows, [col], [{ column: col.id, dir }])
}

/** Rows sorted by several columns in turn (the first sort decides, the next ones break ties). */
export function sortRowsBy(rows: Row[], columns: Column[], sorts: Sort[]): Row[] {
  const keys = sorts.map((s) => ({ col: columns.find((c) => c.id === s.column), sign: s.dir === 'desc' ? -1 : 1 })).filter((k): k is { col: Column; sign: number } => !!k.col)
  if (!keys.length) return rows
  return [...rows].sort((x, y) => {
    for (const { col, sign } of keys) {
      const a = x.values[col.id]
      const b = y.values[col.id]
      // empty values always go last so a sort never buries real data under blanks
      if (isEmpty(a) && isEmpty(b)) continue
      if (isEmpty(a)) return 1
      if (isEmpty(b)) return -1
      const d = sign * cmp(a, b, col)
      if (d) return d
    }
    return 0
  })
}

/** Click on a header with several sorts: that column goes ascending, descending, then leaves the list; the others stay. */
export function nextSorts(sorts: Sort[], column: string): Sort[] {
  const i = sorts.findIndex((s) => s.column === column)
  if (i < 0) return [...sorts, { column, dir: 'asc' }]
  const n = nextSort(sorts[i], column)
  return n ? sorts.map((s, j) => (j === i ? n : s)) : sorts.filter((_, j) => j !== i)
}

/** Sorts and filters of a view: what the user set, or the database's default for that view. */
export interface ViewQuery { sorts?: Sort[]; filters?: Filter[] }

/** Only well-formed sorts and filters on columns that still exist, with empty filters dropped. */
export function cleanQuery(q: unknown, columns: Pick<Column, 'id'>[]): { sorts: Sort[]; filters: Filter[] } {
  const o = (q && typeof q === 'object' ? q : {}) as ViewQuery
  const has = (id: unknown) => typeof id === 'string' && columns.some((c) => c.id === id)
  const sorts = (Array.isArray(o.sorts) ? o.sorts : []).filter((s) => s && has(s.column) && (s.dir === 'asc' || s.dir === 'desc'))
    .filter((s, i, all) => all.findIndex((x) => x.column === s.column) === i).map((s) => ({ column: s.column, dir: s.dir }))
  const filters = (Array.isArray(o.filters) ? o.filters : []).filter((f) => f && has(f.column) && isActive(f))
    .filter((f, i, all) => all.findIndex((x) => x.column === f.column) === i)
  return { sorts, filters }
}

/**
 * What a view opens with: the sorts and filters the user left it with on this machine (`saved`, also when
 * they cleared everything), else the database's default for the view, else nothing.
 */
export function initialQuery(saved: unknown, defaults: unknown, columns: Pick<Column, 'id'>[]): { sorts: Sort[]; filters: Filter[] } {
  return cleanQuery(saved ?? defaults, columns)
}

/** Same sorts and filters (order of sorts matters, order of filters does not). */
export function sameQuery(a: ViewQuery | undefined, b: ViewQuery | undefined): boolean {
  const key = (q: ViewQuery | undefined) => JSON.stringify({ s: q?.sorts ?? [], f: [...(q?.filters ?? [])].sort((x, y) => x.column.localeCompare(y.column)) })
  return key(a) === key(b)
}

/** Hidden from the table, the board and inline views (old databases: the one `hidden` flag). */
export const hiddenInList = (c: Pick<Column, 'hidden'>): boolean => !!c.hidden
/** Hidden from the property list of a row opened as a page; databases made before the two flags hide it where the table does. */
export const hiddenInPage = (c: Pick<Column, 'hidden' | 'hiddenInPage'>): boolean => c.hiddenInPage ?? !!c.hidden
/** The column with one of its two visibilities changed and the other one kept as it shows now. */
export function setHidden<C extends Pick<Column, 'hidden' | 'hiddenInPage'>>(c: C, where: 'list' | 'page', hide: boolean): C {
  const list = where === 'list' ? hide : hiddenInList(c)
  const page = where === 'page' ? hide : hiddenInPage(c)
  const next: C = { ...c, hidden: list || undefined, hiddenInPage: page }
  // when both agree the single old flag says it all, so the schema stays as older versions wrote it
  if (page === list) delete next.hiddenInPage
  if (!next.hidden) delete next.hidden
  return next
}

/** Click on a header: ascending, then descending, then no sort; another column starts ascending. */
export function nextSort(current: Sort | null, column: string): Sort | null {
  if (!current || current.column !== column) return { column, dir: 'asc' }
  return current.dir === 'asc' ? { column, dir: 'desc' } : null
}

/** Local YYYY-MM-DD of an ISO time stamp. */
const localDay = (v: unknown): string => {
  const d = new Date(String(v ?? ''))
  return Number.isNaN(d.getTime()) ? '' : localToday(d)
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

/** `titles` (database -> row id -> title) lets a relation be filtered by the titles it shows. */
export function filterRows(rows: Row[], columns: Column[], filters: Filter[], today = localToday(), titles?: RelationTitles): Row[] {
  const active = filters.filter((f) => isActive(f) && columns.some((c) => c.id === f.column))
  if (!active.length) return rows
  return rows.filter((r) =>
    active.every((f) => {
      const col = columns.find((c) => c.id === f.column)!
      const v = r.values[f.column]
      if (col.type === 'checkbox') return !f.values?.length || f.values.includes(String(Boolean(v)))
      if (col.type === 'select' || col.type === 'status') return !f.values?.length || f.values.includes(String(v ?? ''))
      // a multi-select matches when it has any of the ticked options ('' = no option at all)
      if (col.type === 'multi_select') {
        const list = asList(v)
        return !f.values?.length || f.values.some((x) => (x === '' ? list.length === 0 : list.includes(x)))
      }
      if (isDateLike(col)) return !f.groups?.length || f.groups.includes(dateGroup(col.type === 'date' ? v : localDay(v), today))
      return (f.text ?? '') === '' || fold(valueText(col, v, { titles })).includes(fold(f.text!))
    })
  )
}

/** How many rows carry each option of a select/checkbox column (for the filter's checkbox list). */
export function optionCounts(rows: Row[], col: Column): { value: string; label: string; count: number }[] {
  if (col.type === 'checkbox') {
    return [['true', 'Đã chọn'], ['false', 'Chưa chọn']].map(([value, label]) => ({ value, label, count: rows.filter((r) => String(Boolean(r.values[col.id])) === value).length }))
  }
  const opts = [...optionsOf(col), ...(rows.some((r) => isEmpty(r.values[col.id])) ? [''] : [])]
  const has = (r: Row, value: string) => (isList(col) ? (value === '' ? isEmpty(r.values[col.id]) : asList(r.values[col.id]).includes(value)) : String(r.values[col.id] ?? '') === value)
  return opts.map((value) => ({ value, label: value === '' ? '(trống)' : value, count: rows.filter((r) => has(r, value)).length }))
}

export function dateGroupCounts(rows: Row[], col: Column, today = localToday()): { group: DateGroup; label: string; count: number }[] {
  const v = (r: Row) => (col.type === 'date' ? r.values[col.id] : localDay(r.values[col.id]))
  return DATE_GROUPS.map(([group, label]) => ({ group, label, count: rows.filter((r) => dateGroup(v(r), today) === group).length }))
}

/** Free-text search over every cell (accents and case ignored). */
export function searchRows(rows: Row[], columns: Column[], q: string, titles?: RelationTitles): Row[] {
  const f = fold(q.trim())
  if (!f) return rows
  return rows.filter(
    (r) =>
      // a cloud-only row has no values yet: it shows (and is found by) its file name
      (r.cloudOnly && fold(r.id).includes(f)) ||
      columns.some((c) => fold(valueText(c, r.values[c.id], { titles })).includes(f))
  )
}

/**
 * Rows split by a select / status column, in option order; rows without a value go in a last "(trống)"
 * group. With a multi-select a row shows in the group of each of its options.
 */
export function groupRows(rows: Row[], col: Column): { key: string; label: string; rows: Row[] }[] {
  const opts = optionsOf(col)
  const values = (r: Row) => (col.type === 'multi_select' ? asList(r.values[col.id]) : [String(r.values[col.id] ?? '')])
  const out = opts.map((o) => ({ key: o, label: o, rows: rows.filter((r) => values(r).includes(o)) }))
  const rest = rows.filter((r) => !values(r).some((v) => opts.includes(v)))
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
