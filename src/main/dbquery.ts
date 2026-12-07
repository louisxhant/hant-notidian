import type { Column, Row } from './databases'

export type SortDir = 'asc' | 'desc'

export interface Filter {
  column: string
  value: string // text/select/date/number: compared as text; checkbox: 'true' | 'false'
}

const isEmpty = (v: unknown) => v === undefined || v === null || v === ''

function cmp(a: unknown, b: unknown, type: Column['type']): number {
  // empty values always go last so a sort never buries real data under blanks
  if (isEmpty(a) && isEmpty(b)) return 0
  if (isEmpty(a)) return 1
  if (isEmpty(b)) return -1
  if (type === 'number') return Number(a) - Number(b)
  if (type === 'checkbox') return Number(Boolean(a)) - Number(Boolean(b))
  return String(a).localeCompare(String(b), 'vi', { numeric: true, sensitivity: 'base' })
}

export function sortRows(rows: Row[], col: Column | undefined, dir: SortDir): Row[] {
  if (!col) return rows
  const sign = dir === 'asc' ? 1 : -1
  return [...rows].sort((x, y) => {
    const a = x.values[col.id]
    const b = y.values[col.id]
    if (isEmpty(a) || isEmpty(b)) return cmp(a, b, col.type) // blanks last in both directions
    return sign * cmp(a, b, col.type)
  })
}

const fold = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/đ/g, 'd').toLowerCase()

export function filterRows(rows: Row[], columns: Column[], filters: Filter[]): Row[] {
  const active = filters.filter((f) => f.value !== '' && columns.some((c) => c.id === f.column))
  if (!active.length) return rows
  return rows.filter((r) =>
    active.every((f) => {
      const col = columns.find((c) => c.id === f.column)!
      const v = r.values[f.column]
      if (col.type === 'checkbox') return Boolean(v) === (f.value === 'true')
      if (col.type === 'select' || col.type === 'date' || col.type === 'number') return String(v ?? '') === f.value
      return fold(String(v ?? '')).includes(fold(f.value))
    })
  )
}

/** Column id from a display name: "Hạn chót" -> "han_chot", unique among existing ids. */
export function newColumnId(name: string, existing: string[]): string {
  const base = fold(name).replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '') || 'cot'
  let id = base
  for (let i = 2; existing.includes(id); i++) id = `${base}_${i}`
  return id
}
