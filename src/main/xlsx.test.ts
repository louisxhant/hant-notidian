import { describe, it, expect } from 'vitest'
import { makeZip } from './zip'
import { readXlsx, xlsxToCsv, serialToIso } from './xlsx'
import { csvToTable } from './dbtools'

const sheet = `<?xml version="1.0"?><worksheet><sheetData>
<row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>1</v></c><c r="C1" t="s"><v>2</v></c><c r="D1" t="s"><v>3</v></c></row>
<row r="2"><c r="A2" t="s"><v>4</v></c><c r="B2" s="1"><v>46023</v></c><c r="C2"><v>12.5</v></c><c r="D2" t="b"><v>1</v></c></row>
<row r="3"><c r="A3" t="inlineStr"><is><t>Có, dấu "phẩy"</t></is></c><c r="C3"><f>1+1</f><v>2</v></c></row>
</sheetData></worksheet>`
const shared = `<sst><si><t>Tên</t></si><si><t>Hạn</t></si><si><t>Điểm</t></si><si><t>Xong</t></si><si><r><t>Viết </t></r><r><t>&amp; test</t></r></si></sst>`
const styles = `<styleSheet><cellXfs count="2"><xf numFmtId="0"/><xf numFmtId="14" applyNumberFormat="1"/></cellXfs></styleSheet>`
const xlsx = () => makeZip([
  { name: 'xl/worksheets/sheet1.xml', data: Buffer.from(sheet) },
  { name: 'xl/sharedStrings.xml', data: Buffer.from(shared) },
  { name: 'xl/styles.xml', data: Buffer.from(styles) }
])

describe('xlsx', () => {
  it('reads strings, rich text, dates, numbers, booleans and gaps', () => {
    const rows = readXlsx(xlsx())
    expect(rows[0]).toEqual(['Tên', 'Hạn', 'Điểm', 'Xong'])
    expect(rows[1]).toEqual(['Viết & test', '2026-01-01', '12.5', 'true'])
    expect(rows[2]).toEqual(['Có, dấu "phẩy"', '', '2'])
  })
  it('serial numbers become ISO dates', () => {
    expect(serialToIso(46023)).toBe('2026-01-01')
    expect(serialToIso(25569)).toBe('1970-01-01')
  })
  it('goes through the CSV path into typed columns', () => {
    const t = csvToTable(xlsxToCsv(xlsx()))
    expect(t.columns.map((c) => c.type)).toEqual(['text', 'date', 'number', 'checkbox'])
    expect(t.rows).toHaveLength(2)
    expect(t.rows[1][t.columns[0].id]).toBe('Có, dấu "phẩy"')
  })
  it('rejects a zip that is not a workbook', () => {
    expect(() => readXlsx(makeZip([{ name: 'a.txt', data: Buffer.from('x') }]))).toThrow()
  })
})
