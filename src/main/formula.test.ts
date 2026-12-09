import { describe, it, expect } from 'vitest'
import { evaluateFormula, parseFormula, formatValue, renameFormulaProps, formulaRefs, FormulaError, type FValue } from './formula'

const props: Record<string, FValue> = { Giá: 12000, 'Số lượng': 3, Xong: false, Tên: 'Báo cáo', Hạn: '2026-12-20', Thẻ: ['a', 'b'], Trống: null }
const ev = (src: string) => evaluateFormula(src, {
  prop: (n) => { if (!(n in props)) throw new FormulaError(`Không có thuộc tính “${n}”`); return props[n] },
  now: () => new Date(2026, 11, 9, 10, 0)
})

describe('formula', () => {
  it('does arithmetic with precedence and parentheses', () => {
    expect(ev('1 + 2 * 3')).toBe(7)
    expect(ev('(1 + 2) * 3')).toBe(9)
    expect(ev('-2 + 10 / 4')).toBe(0.5)
    expect(ev('7 % 3')).toBe(1)
    expect(formatValue(ev('0.1 + 0.2'))).toBe('0.3')
  })
  it('reads properties of the row', () => {
    expect(ev('prop("Giá") * prop("Số lượng")')).toBe(36000)
    expect(ev('prop("Tên") + " (" + prop("Số lượng") + ")"')).toBe('Báo cáo (3)')
    expect(ev('prop("Trống") + 1')).toBe(1)
  })
  it('compares, branches and combines with and/or/not', () => {
    expect(ev('if(prop("Giá") > 10000, "đắt", "rẻ")')).toBe('đắt')
    expect(ev('if(prop("Xong"), "✓", "…")')).toBe('…')
    expect(ev('prop("Số lượng") == 3 and not prop("Xong")')).toBe(true)
    expect(ev('1 > 2 || 2 >= 2')).toBe(true)
    expect(ev('"a" != "b"')).toBe(true)
  })
  it('has text and list functions', () => {
    expect(ev('concat("a", 1, true)')).toBe('a1true')
    expect(ev('length("xin chào")')).toBe(8)
    expect(ev('length(prop("Thẻ"))')).toBe(2)
    expect(ev('contains(prop("Thẻ"), "b")')).toBe(true)
    expect(ev('upper("abc")')).toBe('ABC')
    expect(ev('empty(prop("Trống"))')).toBe(true)
    expect(ev('round(2.345, 2)')).toBe(2.35)
  })
  it('works with dates', () => {
    expect(ev('dateBetween(prop("Hạn"), now(), "days")')).toBe(10)
    expect(ev('dateBetween(prop("Hạn"), "2026-11-20", "months")')).toBe(1)
    expect(formatValue(ev('dateAdd(prop("Hạn"), 3, "days")'))).toBe('2026-12-23')
    expect(formatValue(ev('now()'))).toBe('2026-12-09 10:00')
    expect(ev('formatDate(today())')).toBe('2026-12-09')
  })
  it('reports errors instead of running anything', () => {
    expect(() => ev('prop("Không có")')).toThrow('Không có thuộc tính')
    expect(() => ev('1 / 0')).toThrow('Chia cho 0')
    expect(() => ev('"abc" * 2')).toThrow('không phải số')
    expect(() => parseFormula('1 +')).toThrow(FormulaError)
    expect(() => parseFormula('(1 + 2')).toThrow(FormulaError)
    expect(() => parseFormula('alert(1)')).toThrow('Không có hàm')
    expect(() => parseFormula('constructor')).toThrow(FormulaError)
    expect(() => parseFormula('process.exit()')).toThrow(FormulaError)
    expect(() => parseFormula('if(1, 2)')).not.toThrow()
    expect(() => ev('if(1, 2)')).toThrow('tham số')
    expect(() => parseFormula('')).toThrow('trống')
  })
  it('accepts = as equality and single or curly quotes', () => {
    expect(ev("prop('Tên') = “Báo cáo”")).toBe(true)
  })
  it('renames properties inside prop() only, swaps included', () => {
    const m = new Map([['A', 'B'], ['B', 'A'], ['Giá', 'Đơn "giá"']])
    expect(renameFormulaProps('prop("A") + prop( "b" ) + "A" + concat(prop(\'giá\'))', m)).toBe('prop("B") + prop( "A" ) + "A" + concat(prop("Đơn \\"giá\\""))')
    expect(ev(renameFormulaProps('prop("Tên")', new Map([['Tên', 'Tên']])))).toBe('Báo cáo')
    expect(renameFormulaProps('prop("A" +', m)).toBe('prop("A" +')
  })
  it('lists the properties a formula reads', () => {
    expect(formulaRefs('prop("A") + if(prop("B"), 1, 2)')).toEqual({ names: ['A', 'B'], dynamic: false })
    expect(formulaRefs('prop(concat("A", "B"))').dynamic).toBe(true)
  })
})
