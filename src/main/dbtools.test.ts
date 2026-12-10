import { describe, it, expect, beforeEach } from 'vitest'
import { mkdtempSync, readFileSync, writeFileSync, existsSync, readdirSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import matter from 'gray-matter'
import { createDatabase, readDatabase, addRow, updateSettings, renameColumnKey, deleteDatabase, updateCell, updateSchema } from './databases'
import { DB_TEMPLATES, parseCsv, toCsv, guessType, csvToTable, createDatabaseFromCsv, importCsvRows, validateRows, saveRowTemplate, listRowTemplates, deleteRowTemplate, isRealDate } from './dbtools'
import { listTrash, restore, purgeExpired } from './trash'

let root: string
beforeEach(() => { root = mkdtempSync(join(tmpdir(), 'dbt-')) })

describe('database templates', () => {
  it('offers blank, tasks, meetings and books, all valid schemas', async () => {
    expect(DB_TEMPLATES.map((t) => t.label)).toEqual(['Trống', 'Công việc', 'Biên bản họp', 'Đọc sách'])
    for (const t of DB_TEMPLATES) await createDatabase(root, { name: t.label, columns: t.columns })
    const db = await readDatabase(root, 'Công việc')
    expect(db.schema.columns.map((c) => c.id)).toContain('priority')
  })
  it('every template starts with an ID column that numbers new rows', async () => {
    for (const t of DB_TEMPLATES) expect(t.columns[0]).toMatchObject({ id: 'id', type: 'id' })
    const t = DB_TEMPLATES.find((x) => x.id === 'books')!
    await createDatabase(root, { name: 'Sách', columns: t.columns })
    expect((await addRow(root, 'Sách')).values.id).toBe(1)
    expect((await addRow(root, 'Sách')).values.id).toBe(2)
  })
  it('a new row starts from the column defaults', async () => {
    const t = DB_TEMPLATES.find((x) => x.id === 'tasks')!
    await createDatabase(root, { name: 'Việc', columns: t.columns })
    const row = await addRow(root, 'Việc')
    expect(row.values).toMatchObject({ status: 'Chưa bắt đầu', priority: 'Vừa', done: false, title: '' })
  })
})

describe('CSV', () => {
  it('parses quotes, commas, doubled quotes, line breaks and a BOM', () => {
    const csv = '﻿Tên,Ghi chú\r\n"Một, hai","nói ""xin chào"""\r\nBa,"dòng 1\ndòng 2"\r\n'
    expect(parseCsv(csv)).toEqual([['Tên', 'Ghi chú'], ['Một, hai', 'nói "xin chào"'], ['Ba', 'dòng 1\ndòng 2']])
  })
  it('exports with a BOM and quoting, and imports the same data back', () => {
    const db = { schema: { name: 'x', columns: [{ id: 'a', name: 'Tên', type: 'text' as const }, { id: 'b', name: 'Xong', type: 'checkbox' as const }] }, rows: [{ id: '1', values: { a: 'a, "b"', b: true } }, { id: '2', values: { a: 'dòng\nmới', b: false } }] }
    const csv = toCsv(db)
    expect(csv.startsWith('﻿Tên,Xong')).toBe(true)
    const t = csvToTable(csv)
    expect(t.rows).toEqual([{ ten: 'a, "b"', xong: true }, { ten: 'dòng\nmới', xong: false }])
  })
  it('guesses column types', () => {
    expect(guessType(['1', '2.5', ''])).toBe('number')
    expect(guessType(['2026-12-01', '2026-01-31'])).toBe('date')
    expect(guessType(['2026-02-30'])).toBe('text')
    expect(guessType(['true', 'FALSE'])).toBe('checkbox')
    expect(guessType(['a', '1'])).toBe('text')
    expect(isRealDate('2026-12-07')).toBe(true)
  })
  it('creates a database from CSV: one .md file per line, typed values in frontmatter', async () => {
    const r = await createDatabaseFromCsv(root, 'Nhập', 'Tên,Điểm,Hạn\nA,3,2026-12-01\nB,,\n')
    expect(r.rows).toBe(2)
    const db = await readDatabase(root, 'Nhập')
    expect(db.schema.columns.map((c) => [c.id, c.type])).toEqual([['ten', 'text'], ['diem', 'number'], ['han', 'date']])
    expect(db.rows.map((x) => x.values.diem).sort()).toEqual(['', 3])
    expect(readdirSync(join(root, 'Nhập')).filter((f) => f.endsWith('.md'))).toHaveLength(2)
  })
  it('imports into an existing database by column name and reports skipped columns', async () => {
    await createDatabase(root, { name: 'Có sẵn', columns: [{ id: 'title', name: 'Tên', type: 'text' }, { id: 'st', name: 'TT', type: 'select', options: ['A', 'B'] }] })
    const r = await importCsvRows(root, 'Có sẵn', 'tên,tt,lạ\nX,A,1\nY,Z,2\n')
    expect(r).toEqual({ rows: 2, skipped: ['lạ'], ambiguous: [], unmatched: [] })
    const db = await readDatabase(root, 'Có sẵn')
    expect(db.rows.map((x) => x.values.st).sort()).toEqual(['', 'A']) // Z is not an option
  })
})

describe('validateRows', () => {
  it('finds values edited by hand that cannot be right', async () => {
    await createDatabase(root, { name: 'V', columns: [{ id: 'n', name: 'Số', type: 'number' }, { id: 's', name: 'TT', type: 'select', options: ['A'] }, { id: 'd', name: 'Ngày', type: 'date' }, { id: 't', name: 'Tên', type: 'text' }] })
    const row = await addRow(root, 'V')
    const file = join(root, 'V', `${row.id}.md`)
    const { writeFileSync } = await import('fs')
    writeFileSync(file, matter.stringify('', { n: 'abc', s: 'Z', d: '2026-13-40' }))
    const issues = validateRows(await readDatabase(root, 'V'))
    expect(issues.map((i) => i.column).sort()).toEqual(['Ngày', 'Số', 'TT', 'Tên'].sort())
    expect(issues.find((i) => i.column === 'Tên')!.problem).toMatch(/thiếu khoá/)
    expect(validateRows({ schema: { name: 'x', columns: [] }, rows: [] })).toEqual([])
  })
})

describe('row templates', () => {
  beforeEach(async () => {
    await createDatabase(root, { name: 'M', columns: [{ id: 'title', name: 'Tên', type: 'text' }, { id: 'st', name: 'TT', type: 'select', options: ['A', 'B'], default: 'A' }] })
  })
  it('saves a template from a row and new rows start from it (frontmatter and body)', async () => {
    const row = await addRow(root, 'M', undefined, { title: 'Họp tuần' })
    const { writeFileSync } = await import('fs')
    writeFileSync(join(root, 'M', `${row.id}.md`), matter.stringify('## Nội dung\n- ...', { title: 'Họp tuần', st: 'B' }))
    expect(await saveRowTemplate(root, 'M', 'Họp tuần', row.id)).toEqual(['Họp tuần'])
    const made = await addRow(root, 'M', 'Họp tuần')
    expect(made.values).toMatchObject({ title: 'Họp tuần', st: 'B' })
    expect(readFileSync(join(root, 'M', `${made.id}.md`), 'utf8')).toContain('## Nội dung')
    // templates are not rows
    expect((await readDatabase(root, 'M')).rows).toHaveLength(2)
  })
  it('uses the default template when set, and can delete templates', async () => {
    await saveRowTemplate(root, 'M', 'Mẫu')
    await updateSettings(root, 'M', { defaultTemplate: 'Mẫu' })
    expect((await addRow(root, 'M')).values.st).toBe('A')
    expect(await deleteRowTemplate(root, 'M', 'Mẫu')).toEqual([])
    expect(await listRowTemplates(root, 'M')).toEqual([])
  })
  it('rejects names that escape the folder', async () => {
    await expect(saveRowTemplate(root, 'M', '..')).rejects.toThrow()
    await expect(addRow(root, 'M', '../x')).rejects.toThrow()
  })
})

describe('settings, key rename and delete', () => {
  beforeEach(async () => {
    await createDatabase(root, { name: 'S', columns: [{ id: 'title', name: 'Tên', type: 'text' }, { id: 'due', name: 'Hạn', type: 'date' }] })
  })
  it('stores description, default view and display in schema.json', async () => {
    await updateSettings(root, 'S', { description: ' Việc nhà ', defaultView: 'kanban', display: 'inline' })
    expect((await readDatabase(root, 'S')).schema).toMatchObject({ description: 'Việc nhà', defaultView: 'kanban', display: 'inline' })
    await expect(updateSettings(root, 'S', { defaultView: 'x' as never })).rejects.toThrow()
  })
  it('stores default sorts and filters per view, dropping broken ones, and clears them', async () => {
    await updateSettings(root, 'S', { viewDefaults: {
      table: { sorts: [{ column: 'due', dir: 'desc' }, { column: 'gone', dir: 'asc' }], filters: [{ column: 'title', text: 'a' }, { column: 'title', text: '' }] },
      kanban: { sorts: [], filters: [] }
    } })
    expect((await readDatabase(root, 'S')).schema.viewDefaults).toEqual({ table: { sorts: [{ column: 'due', dir: 'desc' }], filters: [{ column: 'title', text: 'a' }] } })
    await updateSettings(root, 'S', { viewDefaults: {} })
    expect((await readDatabase(root, 'S')).schema.viewDefaults).toBeUndefined()
  })
  it('reads the page icon of each row', async () => {
    const a = await addRow(root, 'S', undefined, { title: 'A' })
    const f = join(root, 'S', `${a.id}.md`)
    writeFileSync(f, readFileSync(f, 'utf8').replace('---\n', '---\nicon: 🚀\n'))
    expect((await readDatabase(root, 'S')).rows.find((r) => r.id === a.id)?.icon).toBe('🚀')
  })
  it('keeps settings when the columns change', async () => {
    await updateSettings(root, 'S', { defaultView: 'calendar' })
    await updateSchema(root, 'S', [{ id: 'title', name: 'Tên', type: 'text', hidden: true, default: 'Mới' }])
    const s = (await readDatabase(root, 'S')).schema
    expect(s.defaultView).toBe('calendar')
    expect(s.columns[0]).toMatchObject({ hidden: true, default: 'Mới' })
  })
  it('renames a key in the schema and in every row file, keeping the values', async () => {
    const a = await addRow(root, 'S', undefined, { title: 'A', due: '2026-12-01' })
    const b = await addRow(root, 'S', undefined, { title: 'B' })
    await updateCell(root, 'S', b.id, 'due', '2027-01-01')
    expect(await renameColumnKey(root, 'S', 'due', 'deadline')).toEqual({ rows: 2 })
    const db = await readDatabase(root, 'S')
    expect(db.schema.columns.map((c) => c.id)).toEqual(['title', 'deadline'])
    expect(db.rows.find((r) => r.id === a.id)!.values).toEqual({ title: 'A', deadline: '2026-12-01' })
    expect('due' in db.rows[0].values).toBe(false)
    await expect(renameColumnKey(root, 'S', 'deadline', 'title')).rejects.toThrow(/Đã có cột/)
    await expect(renameColumnKey(root, 'S', 'deadline', 'bad key')).rejects.toThrow(/không hợp lệ/)
  })
  it('deleting a database moves the folder to the trash, restorable, expiring after 30 days', async () => {
    await addRow(root, 'S', undefined, { title: 'A' })
    await deleteDatabase(root, 'S')
    expect(existsSync(join(root, 'S'))).toBe(false)
    const [t] = await listTrash(root)
    expect(t.original).toBe('S')
    expect(await restore(root, t.id)).toBe('S')
    expect((await readDatabase(root, 'S')).rows).toHaveLength(1)
    await deleteDatabase(root, 'S')
    expect(await purgeExpired(root, Date.now() + 29 * 86400000)).toBe(0)
    expect(await purgeExpired(root, Date.now() + 31 * 86400000)).toBe(1)
    expect(await listTrash(root)).toEqual([])
    await expect(deleteDatabase(root, 'Không có')).rejects.toThrow()
  })
})
