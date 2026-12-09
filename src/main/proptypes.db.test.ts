import { describe, it, expect, beforeEach } from 'vitest'
import { mkdtempSync, readFileSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { createDatabase, readDatabase, addRow, updateCell, updateSchema, pressButton, currentUser, renameColumnKey, type Column } from './databases'
import { writePage } from './workspace'
import { toCsv, importCsvRows, validateRows, saveRowTemplate } from './dbtools'
import { sortRows, filterRows, groupRows, optionCounts } from './dbquery'

let root: string
beforeEach(() => { root = mkdtempSync(join(tmpdir(), 'props-')) })

const projects: Column[] = [
  { id: 'title', name: 'Tên', type: 'text' },
  { id: 'budget', name: 'Ngân sách', type: 'number' }
]

describe('new property types in a database', () => {
  it('old schemas and rows still load unchanged', async () => {
    const p = await createDatabase(root, { name: 'Cũ', columns: [{ id: 'title', name: 'Tên', type: 'text' }, { id: 'st', name: 'TT', type: 'select', options: ['A'] }] })
    writeFileSync(join(root, p, 'a.md'), '---\ntitle: X\nst: A\ndue: 2026-12-01\n---\nNội dung\n')
    const db = await readDatabase(root, p)
    expect(db.rows[0].values).toEqual({ title: 'X', st: 'A', due: '2026-12-01' })
    expect(db.relations).toEqual({})
  })

  it('assigns ids on creation and numbers existing rows when an id column is added', async () => {
    const p = await createDatabase(root, { name: 'Việc', columns: [{ id: 'title', name: 'Tên', type: 'text' }] })
    const a = await addRow(root, p)
    const b = await addRow(root, p)
    await updateSchema(root, p, [{ id: 'title', name: 'Tên', type: 'text' }, { id: 'no', name: 'Mã', type: 'id', idPrefix: ' T-K ' }])
    const ids = (await readDatabase(root, p)).rows.map((r) => r.values.no).sort()
    expect(ids).toEqual([1, 2])
    const c = await addRow(root, p)
    expect(c.values.no).toBe(3)
    expect((await readDatabase(root, p)).schema.columns[1].idPrefix).toBe('TK')
    await expect(updateCell(root, p, c.id, 'no', 9)).rejects.toThrow('chỉ đọc')
    expect([a.id, b.id]).toHaveLength(2)
  })

  it('stores created / edited time and user; edited follows cell edits and page body saves', async () => {
    const cols: Column[] = [
      { id: 'title', name: 'Tên', type: 'text' },
      { id: 'ct', name: 'Tạo lúc', type: 'created_time' },
      { id: 'et', name: 'Sửa lúc', type: 'last_edited_time' },
      { id: 'cb', name: 'Người tạo', type: 'created_by' },
      { id: 'eb', name: 'Người sửa', type: 'last_edited_by' }
    ]
    const p = await createDatabase(root, { name: 'Nhật ký', columns: cols })
    const r = await addRow(root, p, undefined, { ct: 'giả', cb: 'giả' })
    expect(r.values.cb).toBe(currentUser())
    expect(r.values.ct).not.toBe('giả')
    const created = String(r.values.ct)
    await new Promise((ok) => setTimeout(ok, 15))
    await updateCell(root, p, r.id, 'title', 'Một')
    const v1 = (await readDatabase(root, p)).rows[0].values
    expect(v1.ct).toBe(created)
    expect(Date.parse(String(v1.et))).toBeGreaterThan(Date.parse(created))
    expect(v1.eb).toBe(currentUser())
    await new Promise((ok) => setTimeout(ok, 15))
    await writePage(root, `${p}/${r.id}.md`, {}, 'Thân trang mới\n')
    const v2 = (await readDatabase(root, p)).rows[0].values
    expect(Date.parse(String(v2.et))).toBeGreaterThan(Date.parse(String(v1.et)))
    expect(v2.title).toBe('Một')
    await expect(updateCell(root, p, r.id, 'ct', '2020-01-01')).rejects.toThrow()
  })

  it('falls back to the file times for rows made before a time column existed', async () => {
    const p = await createDatabase(root, { name: 'Cũ', columns: [{ id: 'title', name: 'Tên', type: 'text' }] })
    await addRow(root, p)
    await updateSchema(root, p, [{ id: 'title', name: 'Tên', type: 'text' }, { id: 'ct', name: 'Tạo', type: 'created_time' }])
    expect(Number.isNaN(Date.parse(String((await readDatabase(root, p)).rows[0].values.ct)))).toBe(false)
  })

  it('writes the fallback creation time into the row before the file is replaced', async () => {
    const p = await createDatabase(root, { name: 'Cũ2', columns: [{ id: 'title', name: 'Tên', type: 'text' }] })
    const r = await addRow(root, p)
    await updateSchema(root, p, [{ id: 'title', name: 'Tên', type: 'text' }, { id: 'ct', name: 'Tạo', type: 'created_time' }])
    const before = String((await readDatabase(root, p)).rows[0].values.ct)
    await new Promise((ok) => setTimeout(ok, 20))
    await updateCell(root, p, r.id, 'title', 'Sửa')
    const file = join(root, p, `${r.id}.md`)
    expect(readFileSync(file, 'utf8')).toMatch(/ct:/)
    expect((await readDatabase(root, p)).rows[0].values.ct).toBe(before)
    // a page-body save too
    const q = await createDatabase(root, { name: 'Cũ3', columns: [{ id: 'title', name: 'Tên', type: 'text' }] })
    const s = await addRow(root, q)
    await updateSchema(root, q, [{ id: 'title', name: 'Tên', type: 'text' }, { id: 'ct', name: 'Tạo', type: 'created_time' }])
    const was = String((await readDatabase(root, q)).rows[0].values.ct)
    await writePage(root, `${q}/${s.id}.md`, {}, 'Thân\n')
    expect(readFileSync(join(root, q, `${s.id}.md`), 'utf8')).toMatch(/ct:/)
    expect((await readDatabase(root, q)).rows[0].values.ct).toBe(was)
  })

  it('never hands out one id twice to overlapping row additions', async () => {
    const p = await createDatabase(root, { name: 'Song song', columns: [{ id: 'title', name: 'Tên', type: 'text' }, { id: 'no', name: 'Mã', type: 'id' }] })
    await Promise.all(Array.from({ length: 6 }, () => addRow(root, p)))
    const ids = (await readDatabase(root, p)).rows.map((r) => r.values.no as number).sort((a, b) => a - b)
    expect(ids).toEqual([1, 2, 3, 4, 5, 6])
  })

  it('renaming a key updates a rollup over a relation to the same database', async () => {
    const p = await createDatabase(root, { name: 'Tự liên kết', columns: [{ id: 'title', name: 'Tên', type: 'text' }, { id: 'pts', name: 'Điểm', type: 'number' }] })
    await updateSchema(root, p, [
      { id: 'title', name: 'Tên', type: 'text' }, { id: 'pts', name: 'Điểm', type: 'number' },
      { id: 'parent', name: 'Cha', type: 'relation', relation: { database: p } },
      { id: 'sum', name: 'Tổng', type: 'rollup', rollup: { relation: 'parent', property: 'pts', aggregate: 'sum' } }
    ])
    const a = await addRow(root, p)
    const b = await addRow(root, p)
    await updateCell(root, p, a.id, 'pts', 7)
    await updateCell(root, p, b.id, 'parent', [a.id])
    await renameColumnKey(root, p, 'pts', 'diem')
    const db = await readDatabase(root, p)
    expect(db.schema.columns.find((c) => c.id === 'sum')?.rollup?.property).toBe('diem')
    expect(db.rows.find((r) => r.id === b.id)?.values.sum).toBe(7)
  })

  it('computes formulas on read and never writes them', async () => {
    const cols: Column[] = [
      { id: 'title', name: 'Tên', type: 'text' },
      { id: 'price', name: 'Giá', type: 'number' },
      { id: 'qty', name: 'Số lượng', type: 'number' },
      { id: 'total', name: 'Thành tiền', type: 'formula', formula: 'prop("Giá") * prop("Số lượng")' },
      { id: 'label', name: 'Nhãn', type: 'formula', formula: 'if(prop("Thành tiền") > 100, "lớn", "nhỏ")' },
      { id: 'loop', name: 'Vòng', type: 'formula', formula: 'prop("Vòng") + 1' }
    ]
    const p = await createDatabase(root, { name: 'Hàng', columns: cols })
    const r = await addRow(root, p)
    await updateCell(root, p, r.id, 'price', 40)
    await updateCell(root, p, r.id, 'qty', '3')
    const v = (await readDatabase(root, p)).rows[0].values
    expect(v.total).toBe(120)
    expect(v.label).toBe('lớn')
    expect(String(v.loop)).toMatch(/^⚠ .*vòng/)
    expect(readFileSync(join(root, p, `${r.id}.md`), 'utf8')).not.toMatch(/total|label|loop/)
    await expect(updateCell(root, p, r.id, 'total', 1)).rejects.toThrow()
    await expect(updateSchema(root, p, [...cols.slice(0, 3), { id: 'bad', name: 'Sai', type: 'formula', formula: 'prop("Giá") *' }])).rejects.toThrow('Công thức')
  })

  it('links rows of another database, rolls up their values and follows renamed rows', async () => {
    const pp = await createDatabase(root, { name: 'Dự án', columns: projects })
    const a = await addRow(root, pp)
    const b = await addRow(root, pp)
    await updateCell(root, pp, a.id, 'title', 'Alpha')
    await updateCell(root, pp, a.id, 'budget', 100)
    await updateCell(root, pp, b.id, 'title', 'Beta')
    await updateCell(root, pp, b.id, 'budget', 50)
    const cols: Column[] = [
      { id: 'title', name: 'Tên', type: 'text' },
      { id: 'proj', name: 'Dự án', type: 'relation', relation: { database: pp } },
      { id: 'sum', name: 'Tổng ngân sách', type: 'rollup', rollup: { relation: 'proj', property: 'budget', aggregate: 'sum' } },
      { id: 'names', name: 'Tên dự án', type: 'rollup', rollup: { relation: 'proj', property: 'title', aggregate: 'show_original' } },
      { id: 'n', name: 'Số dự án', type: 'formula', formula: 'length(prop("Dự án"))' }
    ]
    const tp = await createDatabase(root, { name: 'Việc', columns: cols })
    const t = await addRow(root, tp)
    await updateCell(root, tp, t.id, 'proj', [a.id, b.id])
    await expect(updateCell(root, tp, t.id, 'proj', ['không-có'])).rejects.toThrow()
    let db = await readDatabase(root, tp)
    expect(db.rows[0].values.sum).toBe(150)
    expect(db.rows[0].values.names).toEqual(['Alpha', 'Beta'])
    expect(db.rows[0].values.n).toBe(2)
    expect(db.relations?.[pp].map((x) => x.title).sort()).toEqual(['Alpha', 'Beta'])
    // the CSV shows titles and imports back by title
    expect(toCsv(db)).toContain('"Alpha, Beta"')
    expect(readFileSync(join(root, tp, `${t.id}.md`), 'utf8')).not.toMatch(/sum|names/)
    // a row renamed by "title" naming keeps its links
    const c = await addRow(root, pp)
    const renamed = await updateCell(root, pp, c.id, 'title', 'Gamma', 'title')
    await updateCell(root, tp, t.id, 'proj', [renamed])
    const again = await addRow(root, pp)
    await updateCell(root, tp, t.id, 'proj', [again.id])
    const named = await updateCell(root, pp, again.id, 'title', 'Delta', 'title')
    db = await readDatabase(root, tp)
    expect(db.rows[0].values.proj).toEqual([named])
    expect(db.rows[0].values.names).toEqual(['Delta'])
    // renaming the key of the rolled-up property keeps the rollup working
    await renameColumnKey(root, pp, 'title', 'ten')
    expect((await readDatabase(root, tp)).schema.columns.find((x) => x.id === 'names')?.rollup?.property).toBe('ten')
    const r = await importCsvRows(root, tp, 'Tên,Dự án\nMới,"Alpha, Gamma"\n')
    expect(r.rows).toBe(1)
    const imported = (await readDatabase(root, tp)).rows.find((x) => x.values.title === 'Mới')!
    expect(imported.values.proj).toEqual([a.id, renamed])
    expect(validateRows(await readDatabase(root, tp))).toEqual([])
  })

  it('CSV keeps relation titles with commas and numbers in full through export and import', async () => {
    const pp = await createDatabase(root, { name: 'Đích', columns: projects })
    const a = await addRow(root, pp)
    const b = await addRow(root, pp)
    await updateCell(root, pp, a.id, 'title', 'Hello, world')
    await updateCell(root, pp, b.id, 'title', 'Beta')
    const cols: Column[] = [{ id: 'title', name: 'Tên', type: 'text' }, { id: 'n', name: 'Số', type: 'number' }, { id: 'rel', name: 'LK', type: 'relation', relation: { database: pp } }]
    const tp = await createDatabase(root, { name: 'Nguồn', columns: cols })
    const t = await addRow(root, tp)
    await updateCell(root, tp, t.id, 'n', 123456789012345)
    await updateCell(root, tp, t.id, 'rel', [a.id, b.id])
    const csv = toCsv(await readDatabase(root, tp))
    expect(csv).toContain('123456789012345')
    await importCsvRows(root, tp, csv.replace(/^﻿/, ''))
    const rows = (await readDatabase(root, tp)).rows
    expect(rows).toHaveLength(2)
    for (const r of rows) {
      expect(r.values.n).toBe(123456789012345)
      expect(r.values.rel).toEqual([a.id, b.id])
    }
  })

  it('refuses a relation without a database and a rollup without a relation column', async () => {
    const p = await createDatabase(root, { name: 'X', columns: projects })
    await expect(updateSchema(root, p, [...projects, { id: 'r', name: 'R', type: 'relation' }])).rejects.toThrow('database')
    await expect(updateSchema(root, p, [...projects, { id: 'u', name: 'U', type: 'rollup', rollup: { relation: 'nope', property: 'x', aggregate: 'sum' } }])).rejects.toThrow()
  })

  it('a button sets a property of its row', async () => {
    const cols: Column[] = [
      { id: 'title', name: 'Tên', type: 'text' },
      { id: 'st', name: 'Trạng thái', type: 'status' },
      { id: 'done', name: 'Xong', type: 'checkbox' },
      { id: 'finish', name: 'Hoàn thành', type: 'button', button: { label: 'Xong rồi', property: 'st', value: 'Xong' } },
      { id: 'flip', name: 'Đảo', type: 'button', button: { label: 'Đảo', property: 'done', value: '@toggle' } }
    ]
    const p = await createDatabase(root, { name: 'Nút', columns: cols })
    const schema = (await readDatabase(root, p)).schema
    expect(schema.columns[1].options).toEqual(['Chưa bắt đầu', 'Đang làm', 'Xong'])
    expect(schema.columns[1].statusGroups).toEqual({ 'Chưa bắt đầu': 'todo', 'Đang làm': 'in_progress', Xong: 'done' })
    const r = await addRow(root, p)
    expect(r.values.st).toBe('Chưa bắt đầu')
    await pressButton(root, p, r.id, 'finish')
    await pressButton(root, p, r.id, 'flip')
    const v = (await readDatabase(root, p)).rows[0].values
    expect(v.st).toBe('Xong')
    expect(v.done).toBe(true)
    await expect(updateSchema(root, p, [...cols.slice(0, 3), { id: 'b', name: 'B', type: 'button', button: { label: 'x', property: 'nope', value: '' } }])).rejects.toThrow()
  })

  it('stores multi-select, person, files, url, email, phone and place', async () => {
    const cols: Column[] = [
      { id: 'title', name: 'Tên', type: 'text' },
      { id: 'tags', name: 'Thẻ', type: 'multi_select', options: ['đỏ', 'xanh'], default: 'xanh' },
      { id: 'who', name: 'Người', type: 'person' },
      { id: 'att', name: 'Tệp', type: 'files' },
      { id: 'web', name: 'Web', type: 'url' },
      { id: 'mail', name: 'Email', type: 'email' },
      { id: 'tel', name: 'ĐT', type: 'phone' },
      { id: 'at', name: 'Nơi', type: 'place' }
    ]
    const p = await createDatabase(root, { name: 'Đủ loại', columns: cols })
    const r = await addRow(root, p)
    expect(r.values.tags).toEqual(['xanh'])
    await updateCell(root, p, r.id, 'tags', ['đỏ', 'xanh'])
    await updateCell(root, p, r.id, 'who', 'An, Bình')
    await updateCell(root, p, r.id, 'att', ['assets/a.pdf', 'https://x.vn'])
    await updateCell(root, p, r.id, 'web', 'fpt.com')
    await updateCell(root, p, r.id, 'mail', 'an@fpt.com')
    await updateCell(root, p, r.id, 'tel', '0912 345 678')
    await updateCell(root, p, r.id, 'at', 'Hà Nội')
    await expect(updateCell(root, p, r.id, 'mail', 'sai')).rejects.toThrow()
    await expect(updateCell(root, p, r.id, 'tags', ['tím'])).rejects.toThrow()
    const db = await readDatabase(root, p)
    expect(db.rows[0].values).toMatchObject({ tags: ['đỏ', 'xanh'], who: ['An', 'Bình'], att: ['assets/a.pdf', 'https://x.vn'], web: 'fpt.com', mail: 'an@fpt.com', tel: '0912 345 678', at: 'Hà Nội' })
    expect(validateRows(db)).toEqual([])
    expect(toCsv(db).split('\r\n')[1]).toContain('"đỏ, xanh","An, Bình"')
  })
})

describe('review fixes', () => {
  it('renaming a property rewrites prop("old name") in the formulas of the database', async () => {
    const cols: Column[] = [
      { id: 'price', name: 'Price', type: 'number' },
      { id: 'f', name: 'Gấp đôi', type: 'formula', formula: 'prop("price") * 2 + prop(\'Price\') * 0' }
    ]
    const p = await createDatabase(root, { name: 'Đổi tên', columns: cols })
    const r = await addRow(root, p)
    await updateCell(root, p, r.id, 'price', 21)
    const s = await updateSchema(root, p, [{ ...cols[0], name: 'Cost' }, cols[1]])
    expect(s.columns[1].formula).toBe('prop("Cost") * 2 + prop("Cost") * 0')
    expect((await readDatabase(root, p)).rows[0].values.f).toBe(42)
  })

  it('refuses to roll up a formula built on a rollup of the linked database', async () => {
    const c = await createDatabase(root, { name: 'C', columns: projects })
    const x = await addRow(root, c)
    await updateCell(root, c, x.id, 'budget', 10)
    const b = await createDatabase(root, {
      name: 'B',
      columns: [
        { id: 'title', name: 'Tên', type: 'text' },
        { id: 'rel', name: 'LK', type: 'relation', relation: { database: c } },
        { id: 's', name: 'S', type: 'rollup', rollup: { relation: 'rel', property: 'budget', aggregate: 'sum' } },
        { id: 'f', name: 'F', type: 'formula', formula: 'prop("S") * 2' },
        { id: 'g', name: 'G', type: 'formula', formula: 'prop("F") + 1' },
        { id: 'n', name: 'N', type: 'number' }
      ]
    })
    const y = await addRow(root, b)
    await updateCell(root, b, y.id, 'rel', [x.id])
    expect((await readDatabase(root, b)).rows[0].values.g).toBe(21)
    const aCols: Column[] = [{ id: 'title', name: 'Tên', type: 'text' }, { id: 'rel', name: 'LK', type: 'relation', relation: { database: b } }]
    const a = await createDatabase(root, { name: 'A', columns: aCols })
    await expect(updateSchema(root, a, [...aCols, { id: 'r', name: 'R', type: 'rollup', rollup: { relation: 'rel', property: 'g', aggregate: 'sum' } }])).rejects.toThrow('tổng hợp')
    // fine for a property that does not depend on a rollup
    await updateSchema(root, a, [...aCols, { id: 'r', name: 'R', type: 'rollup', rollup: { relation: 'rel', property: 'n', aggregate: 'sum' } }])
    // a schema edited by hand still shows a warning rather than a wrong number
    writeFileSync(join(root, a, 'schema.json'), JSON.stringify({ name: 'A', columns: [...aCols, { id: 'r', name: 'R', type: 'rollup', rollup: { relation: 'rel', property: 'f', aggregate: 'sum' } }] }))
    const row = await addRow(root, a)
    await updateCell(root, a, row.id, 'rel', [y.id])
    expect(String((await readDatabase(root, a)).rows[0].values.r)).toMatch(/^⚠ .*tổng hợp/)
  })

  it('CSV import leaves out a relation title shared by several rows and reports it', async () => {
    const t = await createDatabase(root, { name: 'Đích2', columns: projects })
    const one = await addRow(root, t)
    const two = await addRow(root, t)
    const three = await addRow(root, t)
    await updateCell(root, t, one.id, 'title', 'Trùng')
    await updateCell(root, t, two.id, 'title', 'trùng')
    await updateCell(root, t, three.id, 'title', 'Riêng')
    const s = await createDatabase(root, { name: 'Nguồn2', columns: [{ id: 'title', name: 'Tên', type: 'text' }, { id: 'rel', name: 'LK', type: 'relation', relation: { database: t } }] })
    const r = await importCsvRows(root, s, 'Tên,LK\nA,"Trùng, riêng, TRÙNG, Không có"\n')
    expect(r.ambiguous).toEqual(['LK: TRÙNG'])
    expect(r.unmatched).toEqual(['LK: Không có'])
    // the exact-case title is unique, so it still links; "riêng" matches without case
    expect((await readDatabase(root, s)).rows[0].values.rel).toEqual([one.id, three.id])
  })

  it('a renamed linked row is followed in saved row templates too', async () => {
    const t = await createDatabase(root, { name: 'Đích3', columns: projects })
    const target = await addRow(root, t)
    const s = await createDatabase(root, { name: 'Nguồn3', columns: [{ id: 'title', name: 'Tên', type: 'text' }, { id: 'rel', name: 'LK', type: 'relation', relation: { database: t } }] })
    const src = await addRow(root, s)
    await updateCell(root, s, src.id, 'rel', [target.id])
    await saveRowTemplate(root, s, 'Mẫu', src.id)
    const renamed = await updateCell(root, t, target.id, 'title', 'Tên mới', 'title')
    expect(readFileSync(join(root, s, '_templates', 'Mẫu.md'), 'utf8')).toContain(renamed)
    const made = await addRow(root, s, 'Mẫu')
    expect(made.values.rel).toEqual([renamed])
  })
})

describe('sorting, filtering and grouping of new types', () => {
  const st: Column = { id: 'st', name: 'TT', type: 'status', options: ['Mở', 'Làm', 'Đóng'] }
  const tags: Column = { id: 'tags', name: 'Thẻ', type: 'multi_select', options: ['a', 'b', 'c'] }
  const no: Column = { id: 'no', name: 'Mã', type: 'id' }
  const ct: Column = { id: 'ct', name: 'Tạo', type: 'created_time' }
  const f: Column = { id: 'f', name: 'F', type: 'formula', formula: '1' }
  const rows = [
    { id: '1', values: { st: 'Đóng', tags: ['b'], no: 10, ct: '2026-12-05T10:00:00.000Z', f: 9 } },
    { id: '2', values: { st: 'Mở', tags: ['c', 'a'], no: 2, ct: '2026-12-01T10:00:00.000Z', f: 10 } },
    { id: '3', values: { st: '', tags: [], no: 5, ct: '2026-12-08T10:00:00.000Z', f: '' } }
  ]
  const ids = (r: { id: string }[]) => r.map((x) => x.id)
  it('sorts status by option order, multi-select by first option, ids and computed numbers numerically, times as times', () => {
    expect(ids(sortRows(rows, st, 'asc'))).toEqual(['2', '1', '3'])
    expect(ids(sortRows(rows, tags, 'asc'))).toEqual(['2', '1', '3'])
    expect(ids(sortRows(rows, no, 'asc'))).toEqual(['2', '3', '1'])
    expect(ids(sortRows(rows, ct, 'desc'))).toEqual(['3', '1', '2'])
    expect(ids(sortRows(rows, f, 'asc'))).toEqual(['1', '2', '3'])
  })
  it('filters multi-select by any ticked option, status by value, times by day bucket', () => {
    const cols = [st, tags, ct]
    expect(ids(filterRows(rows, cols, [{ column: 'tags', values: ['a', 'b'] }]))).toEqual(['1', '2'])
    expect(ids(filterRows(rows, cols, [{ column: 'tags', values: [''] }]))).toEqual(['3'])
    expect(ids(filterRows(rows, cols, [{ column: 'st', values: ['Mở'] }]))).toEqual(['2'])
    expect(ids(filterRows(rows, cols, [{ column: 'ct', groups: ['overdue'] }], '2026-12-06'))).toEqual(['1', '2'])
    expect(optionCounts(rows, tags).map((o) => o.count)).toEqual([1, 1, 1, 1])
  })
  it('groups by status and multi-select (a row in each of its options)', () => {
    expect(groupRows(rows, st).map((g) => [g.key, ids(g.rows)])).toEqual([['Mở', ['2']], ['Làm', []], ['Đóng', ['1']], ['', ['3']]])
    expect(groupRows(rows, tags).map((g) => [g.key, ids(g.rows)])).toEqual([['a', ['2']], ['b', ['1']], ['c', ['2']], ['', ['3']]])
  })
})

describe('column icons', () => {
  it('keeps a short icon, drops an empty one and refuses a long one', async () => {
    const rel = await createDatabase(root, { name: 'Ic', columns: [{ id: 'title', name: 'Tên', type: 'text' }, { id: 'n', name: 'Số', type: 'number' }] })
    const s = await updateSchema(root, rel, [{ id: 'title', name: 'Tên', type: 'text', icon: ' 📌 ' }, { id: 'n', name: 'Số', type: 'number', icon: '' }])
    expect(s.columns[0].icon).toBe('📌')
    expect('icon' in s.columns[1]).toBe(false)
    await expect(updateSchema(root, rel, [{ id: 'title', name: 'Tên', type: 'text', icon: 'abcdefghij' }, { id: 'n', name: 'Số', type: 'number' }])).rejects.toThrow()
  })
})
