import { describe, it, expect } from 'vitest'
import { sortRows, filterRows, newColumnId } from './dbquery'
import type { Column, Row } from './databases'

const cols: Column[] = [
  { id: 'title', name: 'Tên', type: 'text' },
  { id: 'pts', name: 'Điểm', type: 'number' },
  { id: 'done', name: 'Xong', type: 'checkbox' },
  { id: 'st', name: 'TT', type: 'select', options: ['A', 'B'] }
]
const rows: Row[] = [
  { id: '1', values: { title: 'Đi chợ', pts: 10, done: false, st: 'A' } },
  { id: '2', values: { title: 'Ăn sáng', pts: 2, done: true, st: 'B' } },
  { id: '3', values: { title: '', pts: '', done: false, st: '' } },
  { id: '4', values: { title: 'Bơi', pts: 5, done: true, st: 'A' } }
]
const ids = (r: Row[]) => r.map((x) => x.id)

describe('sortRows', () => {
  it('sorts numbers numerically, not as text', () => {
    expect(ids(sortRows(rows, cols[1], 'asc'))).toEqual(['2', '4', '1', '3'])
    expect(ids(sortRows(rows, cols[1], 'desc'))).toEqual(['1', '4', '2', '3'])
  })
  it('keeps blanks last in both directions', () => {
    expect(ids(sortRows(rows, cols[0], 'asc')).at(-1)).toBe('3')
    expect(ids(sortRows(rows, cols[0], 'desc')).at(-1)).toBe('3')
  })
  it('sorts Vietnamese text by locale', () => {
    expect(ids(sortRows(rows, cols[0], 'asc')).slice(0, 3)).toEqual(['2', '4', '1'])
  })
  it('does not mutate and ignores unknown column', () => {
    const copy = [...rows]
    sortRows(rows, cols[1], 'asc')
    expect(rows).toEqual(copy)
    expect(sortRows(rows, undefined, 'asc')).toBe(rows)
  })
})

describe('filterRows', () => {
  it('text filter ignores case and diacritics', () => {
    expect(ids(filterRows(rows, cols, [{ column: 'title', value: 'cho' }]))).toEqual(['1'])
    expect(ids(filterRows(rows, cols, [{ column: 'title', value: 'AN SANG' }]))).toEqual(['2'])
  })
  it('checkbox and select filters, combined with AND', () => {
    expect(ids(filterRows(rows, cols, [{ column: 'done', value: 'true' }]))).toEqual(['2', '4'])
    expect(ids(filterRows(rows, cols, [{ column: 'done', value: 'true' }, { column: 'st', value: 'A' }]))).toEqual(['4'])
  })
  it('empty or unknown filters are ignored', () => {
    expect(filterRows(rows, cols, [{ column: 'title', value: '' }, { column: 'nope', value: 'x' }])).toBe(rows)
  })
})

describe('newColumnId', () => {
  it('makes a safe unique id', () => {
    expect(newColumnId('Hạn chót', [])).toBe('han_chot')
    expect(newColumnId('Hạn chót', ['han_chot'])).toBe('han_chot_2')
    expect(newColumnId('???', [])).toBe('cot')
  })
})
