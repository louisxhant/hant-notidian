import { describe, it, expect } from 'vitest'
import { coerceValue, coerceLoose, asList, valueText, linkHref, aggregate, statusGroupOf, optionsOf, normalizeFile, splitCsvList, joinCsvList } from './proptypes'
import type { Column } from './databases'

const col = (type: Column['type'], extra: Partial<Column> = {}): Column => ({ id: 'x', name: 'X', type, ...extra })

describe('coerceValue', () => {
  it('keeps the old types as before', () => {
    expect(coerceValue(col('number'), '5')).toBe(5)
    expect(coerceValue(col('number'), '')).toBe('')
    expect(() => coerceValue(col('number'), 'abc')).toThrow()
    expect(coerceValue(col('checkbox'), true)).toBe(true)
    expect(coerceValue(col('checkbox'), 'false')).toBe(false)
    expect(() => coerceValue(col('select', { options: ['A'] }), 'B')).toThrow()
  })
  it('multi-select keeps a list of known options', () => {
    const c = col('multi_select', { options: ['A', 'B', 'C'] })
    expect(coerceValue(c, ['B', 'A', 'B'])).toEqual(['B', 'A'])
    expect(coerceValue(c, 'A, C')).toEqual(['A', 'C'])
    expect(() => coerceValue(c, ['Z'])).toThrow('Z')
    expect(coerceLoose(c, 'A, Z')).toEqual(['A'])
  })
  it('status uses its options, or the default three', () => {
    expect(coerceValue(col('status'), 'Đang làm')).toBe('Đang làm')
    expect(() => coerceValue(col('status'), 'Khác')).toThrow()
    expect(optionsOf(col('status'))).toEqual(['Chưa bắt đầu', 'Đang làm', 'Xong'])
    expect(statusGroupOf(col('status'), 'Xong')).toBe('done')
    expect(statusGroupOf(col('status', { options: ['Mở', 'Đóng'], statusGroups: { Đóng: 'done' } }), 'Mở')).toBe('todo')
  })
  it('people, files and relations are lists', () => {
    expect(coerceValue(col('person'), 'An, Bình , ,An')).toEqual(['An', 'Bình'])
    expect(coerceValue(col('files'), ['https://x.vn/a.pdf', 'docs\\a.pdf', './b.png'])).toEqual(['https://x.vn/a.pdf', 'docs/a.pdf', 'b.png'])
    expect(() => coerceValue(col('files'), ['../secret.txt'])).toThrow()
    expect(() => coerceValue(col('files'), ['C:\\Windows\\x.exe'])).toThrow()
    expect(() => normalizeFile('/etc/passwd')).toThrow()
    expect(coerceValue(col('relation'), ['row-1', 'row-2'])).toEqual(['row-1', 'row-2'])
    expect(asList(undefined)).toEqual([])
  })
  it('checks url / email / phone loosely', () => {
    expect(coerceValue(col('url'), ' example.com/a ')).toBe('example.com/a')
    expect(coerceValue(col('url'), 'https://a.b')).toBe('https://a.b')
    expect(() => coerceValue(col('url'), 'not a link')).toThrow()
    expect(coerceValue(col('email'), 'an@fpt.com')).toBe('an@fpt.com')
    expect(() => coerceValue(col('email'), 'an@')).toThrow()
    expect(coerceValue(col('phone'), '+84 912 345 678')).toBe('+84 912 345 678')
    expect(() => coerceValue(col('phone'), 'gọi tôi')).toThrow()
    expect(coerceValue(col('email'), '')).toBe('')
  })
  it('refuses read-only types', () => {
    for (const t of ['id', 'created_time', 'last_edited_time', 'created_by', 'last_edited_by', 'formula', 'rollup', 'button'] as const) {
      expect(() => coerceValue(col(t), 'x')).toThrow()
    }
  })
})

describe('display', () => {
  it('formats values per type', () => {
    expect(valueText(col('id', { idPrefix: 'TASK' }), 7)).toBe('TASK-7')
    expect(valueText(col('id'), 7)).toBe('7')
    expect(valueText(col('multi_select'), ['a', 'b'])).toBe('a, b')
    expect(valueText(col('relation', { relation: { database: 'D' } }), ['r1', 'r2'], { titles: { D: { r1: 'Một' } } })).toBe('Một, r2')
    // the same row id in another linked database does not lend its title
    expect(valueText(col('relation', { relation: { database: 'E' } }), ['r1'], { titles: { D: { r1: 'Một' }, E: { r1: 'Khác' } } })).toBe('Khác')
    expect(valueText(col('number'), 123456789012345, { csv: true })).toBe('123456789012345')
    expect(valueText(col('number'), 0.1 + 0.2, { csv: true })).toBe(String(0.1 + 0.2))
    expect(valueText(col('checkbox'), true)).toBe('✓')
    expect(valueText(col('checkbox'), false, { csv: true })).toBe('false')
    expect(valueText(col('formula'), 0.1 + 0.2)).toBe('0.3')
    const d = new Date(2026, 11, 9, 8, 5)
    expect(valueText(col('created_time'), d.toISOString())).toBe('2026-12-09 08:05')
  })
  it('encodes lists in a CSV cell so commas inside an item survive', () => {
    const c = col('relation', { relation: { database: 'D' } })
    const text = valueText(c, ['a', 'b'], { csv: true, titles: { D: { a: 'Hello, world', b: 'C:\\x' } } })
    expect(text).toBe('Hello\\, world, C:\\\\x')
    expect(splitCsvList(text)).toEqual(['Hello, world', 'C:\\x'])
    expect(splitCsvList('Alpha, Beta')).toEqual(['Alpha', 'Beta'])
    expect(splitCsvList(joinCsvList(['a\\', 'b']))).toEqual(['a\\', 'b'])
  })
  it('links url, email, phone and place', () => {
    expect(linkHref(col('url'), 'example.com')).toBe('https://example.com')
    expect(linkHref(col('email'), 'a@b.vn')).toBe('mailto:a@b.vn')
    expect(linkHref(col('phone'), '+84 (912) 345-678')).toBe('tel:+84912345678')
    expect(linkHref(col('place'), 'Hà Nội')).toBe('https://www.openstreetmap.org/search?query=H%C3%A0%20N%E1%BB%99i')
    expect(linkHref(col('url'), '')).toBeNull()
  })
})

describe('aggregate (rollup)', () => {
  it('counts, sums, averages and picks min / max', () => {
    expect(aggregate('count', [1, '', 3], 3)).toBe(3)
    expect(aggregate('count_values', [1, '', 3], 3)).toBe(2)
    expect(aggregate('sum', [1, '', 3], 3)).toBe(4)
    expect(aggregate('avg', [1, 2], 2)).toBe(1.5)
    expect(aggregate('min', [5, 2, 9], 3)).toBe(2)
    expect(aggregate('max', ['2026-01-02', '2026-03-01'], 2)).toBe('2026-03-01')
    expect(aggregate('avg', [], 0)).toBe('')
    expect(aggregate('sum', [], 0)).toBe(0)
  })
  it('shows the original values, lists flattened', () => {
    expect(aggregate('show_original', ['a', ['b', 'c'], true], 3)).toEqual(['a', 'b', 'c', '✓'])
  })
})
