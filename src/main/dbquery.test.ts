import { describe, it, expect } from 'vitest'
import { sortRows, filterRows, newColumnId, nextSort, dateGroup, optionCounts, dateGroupCounts, searchRows, groupRows, sortRowsBy, nextSorts, initialQuery, cleanQuery, sameQuery, hiddenInList, hiddenInPage, setHidden } from './dbquery'
import type { Column, Row } from './databases'

const cols: Column[] = [
  { id: 'title', name: 'Tên', type: 'text' },
  { id: 'pts', name: 'Điểm', type: 'number' },
  { id: 'done', name: 'Xong', type: 'checkbox' },
  { id: 'st', name: 'Trạng thái', type: 'select', options: ['Chưa bắt đầu', 'Đang làm', 'Xong'] },
  { id: 'due', name: 'Hạn', type: 'date' }
]
const rows: Row[] = [
  { id: '1', values: { title: 'Đi chợ', pts: 10, done: false, st: 'Xong', due: '2026-12-01' } },
  { id: '2', values: { title: 'Ăn sáng', pts: 2, done: true, st: 'Chưa bắt đầu', due: '2026-12-09' } },
  { id: '3', values: { title: '', pts: '', done: false, st: '', due: '' } },
  { id: '4', values: { title: 'Bơi', pts: 5, done: true, st: 'Đang làm', due: '2027-02-01' } }
]
const ids = (r: Row[]) => r.map((x) => x.id)
const TODAY = '2026-12-07'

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
  it('sorts status in business order, not alphabetically', () => {
    expect(ids(sortRows(rows, cols[3], 'asc'))).toEqual(['2', '4', '1', '3'])
    expect(ids(sortRows(rows, cols[3], 'desc'))).toEqual(['1', '4', '2', '3'])
  })
  it('sorts dates as dates', () => {
    expect(ids(sortRows(rows, cols[4], 'asc'))).toEqual(['1', '2', '4', '3'])
  })
  it('puts values that are not in the option list after the listed ones', () => {
    const odd: Row[] = [{ id: 'a', values: { st: 'Lạ' } }, { id: 'b', values: { st: 'Xong' } }]
    expect(ids(sortRows(odd, cols[3], 'asc'))).toEqual(['b', 'a'])
  })
})

describe('nextSort', () => {
  it('cycles ascending, descending, none and restarts on another column', () => {
    let s = nextSort(null, 'a')
    expect(s).toEqual({ column: 'a', dir: 'asc' })
    s = nextSort(s, 'a')
    expect(s).toEqual({ column: 'a', dir: 'desc' })
    expect(nextSort(s, 'a')).toBeNull()
    expect(nextSort(s, 'b')).toEqual({ column: 'b', dir: 'asc' })
  })
})

describe('filterRows', () => {
  it('filters select columns by several chosen options, including empty', () => {
    expect(ids(filterRows(rows, cols, [{ column: 'st', values: ['Xong', 'Đang làm'] }], TODAY))).toEqual(['1', '4'])
    expect(ids(filterRows(rows, cols, [{ column: 'st', values: [''] }], TODAY))).toEqual(['3'])
  })
  it('filters checkboxes and text (accents ignored), all filters together', () => {
    expect(ids(filterRows(rows, cols, [{ column: 'done', values: ['true'] }], TODAY))).toEqual(['2', '4'])
    expect(ids(filterRows(rows, cols, [{ column: 'title', text: 'an sang' }], TODAY))).toEqual(['2'])
    expect(ids(filterRows(rows, cols, [{ column: 'done', values: ['true'] }, { column: 'pts', text: '5' }], TODAY))).toEqual(['4'])
  })
  it('filters dates into overdue / next 7 days / later / none', () => {
    expect(dateGroup('2026-12-06', TODAY)).toBe('overdue')
    expect(dateGroup('2026-12-07', TODAY)).toBe('week')
    expect(dateGroup('2026-12-14', TODAY)).toBe('week')
    expect(dateGroup('2026-12-15', TODAY)).toBe('later')
    expect(dateGroup('', TODAY)).toBe('none')
    expect(ids(filterRows(rows, cols, [{ column: 'due', groups: ['overdue', 'none'] }], TODAY))).toEqual(['1', '3'])
  })
  it('ignores empty filters and unknown columns', () => {
    expect(filterRows(rows, cols, [{ column: 'st', values: [] }, { column: 'zzz', text: 'x' }], TODAY)).toBe(rows)
  })
})

describe('counts, search and grouping', () => {
  it('counts rows per option for the filter list', () => {
    expect(optionCounts(rows, cols[3])).toEqual([
      { value: 'Chưa bắt đầu', label: 'Chưa bắt đầu', count: 1 }, { value: 'Đang làm', label: 'Đang làm', count: 1 },
      { value: 'Xong', label: 'Xong', count: 1 }, { value: '', label: '(trống)', count: 1 }
    ])
    expect(optionCounts(rows, cols[2]).map((o) => o.count)).toEqual([2, 2])
    expect(dateGroupCounts(rows, cols[4], TODAY).map((g) => g.count)).toEqual([1, 1, 1, 1])
  })
  it('searches every cell ignoring accents', () => {
    expect(ids(searchRows(rows, cols, 'boi'))).toEqual(['4'])
    expect(searchRows(rows, cols, '  ')).toBe(rows)
  })
  it('finds a cloud-only row by its file name', () => {
    const cloud = [...rows, { id: 'Báo cáo quý', values: {}, cloudOnly: true }, { id: 'bao cao local', values: {} }]
    expect(ids(searchRows(cloud, cols, 'bao cao'))).toEqual(['Báo cáo quý'])
  })
  it('groups by a select column in option order', () => {
    expect(groupRows(rows, cols[3]).map((g) => [g.label, g.rows.length])).toEqual([['Chưa bắt đầu', 1], ['Đang làm', 1], ['Xong', 1], ['(trống)', 1]])
  })
})

describe('newColumnId', () => {
  it('makes unique ascii ids from names', () => {
    expect(newColumnId('Hạn chót', [])).toBe('han_chot')
    expect(newColumnId('Hạn chót', ['han_chot'])).toBe('han_chot_2')
    expect(newColumnId('???', [])).toBe('cot')
    expect(newColumnId('Điểm', [])).toBe('diem') // capital Đ too
    expect(searchRows(rows, cols, 'DI CHO').length).toBe(1)
  })
})

describe('several sorts, saved queries, two hidden flags', () => {
  it('sorts by the first column, then the next one on ties', () => {
    const r: Row[] = [
      { id: 'a', values: { st: 'Xong', pts: 1 } },
      { id: 'b', values: { st: 'Đang làm', pts: 3 } },
      { id: 'c', values: { st: 'Xong', pts: 5 } },
      { id: 'd', values: { st: 'Đang làm', pts: 2 } }
    ]
    expect(ids(sortRowsBy(r, cols, [{ column: 'st', dir: 'asc' }, { column: 'pts', dir: 'desc' }]))).toEqual(['b', 'd', 'c', 'a'])
    expect(ids(sortRowsBy(r, cols, []))).toEqual(['a', 'b', 'c', 'd'])
  })
  it('cycles one header among several sorts', () => {
    const s = [{ column: 'st', dir: 'asc' as const }]
    expect(nextSorts(s, 'pts')).toEqual([{ column: 'st', dir: 'asc' }, { column: 'pts', dir: 'asc' }])
    expect(nextSorts(s, 'st')).toEqual([{ column: 'st', dir: 'desc' }])
    expect(nextSorts([{ column: 'st', dir: 'desc' }], 'st')).toEqual([])
  })
  it('opens with what the user saved, else the default, dropping columns that are gone', () => {
    const def = { sorts: [{ column: 'pts', dir: 'desc' }], filters: [{ column: 'done', values: ['true'] }] }
    expect(initialQuery(undefined, def, cols)).toEqual(def)
    expect(initialQuery({ sorts: [], filters: [] }, def, cols)).toEqual({ sorts: [], filters: [] })
    expect(initialQuery(undefined, undefined, cols)).toEqual({ sorts: [], filters: [] })
    expect(cleanQuery({ sorts: [{ column: 'x', dir: 'asc' }, { column: 'pts', dir: 'up' }], filters: [{ column: 'title' }] }, cols)).toEqual({ sorts: [], filters: [] })
    expect(sameQuery({ filters: [{ column: 'a', text: '1' }, { column: 'b', text: '2' }] }, { sorts: [], filters: [{ column: 'b', text: '2' }, { column: 'a', text: '1' }] })).toBe(true)
  })
  it('keeps hiding in the table and in the row page apart, reading old databases as before', () => {
    const old: Column = { id: 'x', name: 'X', type: 'text', hidden: true }
    expect([hiddenInList(old), hiddenInPage(old)]).toEqual([true, true])
    const shownInList = setHidden(old, 'list', false)
    expect([hiddenInList(shownInList), hiddenInPage(shownInList)]).toEqual([false, true])
    expect(shownInList).toEqual({ id: 'x', name: 'X', type: 'text', hiddenInPage: true })
    const both = setHidden(setHidden(shownInList, 'list', true), 'page', true)
    expect(both).toEqual(old)
    expect(setHidden(setHidden(old, 'list', false), 'page', false)).toEqual({ id: 'x', name: 'X', type: 'text' })
  })
})
