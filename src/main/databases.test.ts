import { describe, it, expect, beforeEach } from 'vitest'
import { mkdtempSync, readdirSync, readFileSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { createDatabase, readDatabase, addRow, updateCell, deleteRow, listDatabases, updateSchema, type Schema, type Column } from './databases'
import { listPages } from './workspace'

let root: string
const schema: Schema = {
  name: 'Công việc',
  columns: [
    { id: 'title', name: 'Tên', type: 'text' },
    { id: 'done', name: 'Xong', type: 'checkbox' },
    { id: 'points', name: 'Điểm', type: 'number' },
    { id: 'status', name: 'Trạng thái', type: 'select', options: ['Mới', 'Đang làm'] }
  ]
}
beforeEach(() => { root = mkdtempSync(join(tmpdir(), 'db-')) })

describe('databases', () => {
  it('creates schema.json and lists the database', async () => {
    const p = await createDatabase(root, schema)
    expect(readdirSync(join(root, p))).toEqual(['schema.json'])
    expect(await listDatabases(root)).toEqual([{ path: 'Công việc', name: 'Công việc' }])
  })
  it('refuses duplicates and bad schemas', async () => {
    await createDatabase(root, schema)
    await expect(createDatabase(root, schema)).rejects.toThrow()
    await expect(createDatabase(root, { name: 'X', columns: [{ id: 'a b', name: 'a', type: 'text' }] })).rejects.toThrow()
    await expect(createDatabase(root, { name: 'Y', columns: [{ id: 'a', name: 'a', type: 'text' }, { id: 'a', name: 'b', type: 'text' }] })).rejects.toThrow()
  })
  it('adds a row with defaults as one .md file', async () => {
    const p = await createDatabase(root, schema)
    const r = await addRow(root, p)
    const db = await readDatabase(root, p)
    expect(db.rows).toHaveLength(1)
    expect(db.rows[0].values).toMatchObject({ title: '', done: false })
    expect(readFileSync(join(root, p, `${r.id}.md`), 'utf8')).toContain('done: false')
  })
  it('updates and coerces cells', async () => {
    const p = await createDatabase(root, schema)
    const r = await addRow(root, p)
    await updateCell(root, p, r.id, 'title', 'Viết test')
    await updateCell(root, p, r.id, 'points', '5')
    await updateCell(root, p, r.id, 'done', true)
    await updateCell(root, p, r.id, 'status', 'Đang làm')
    expect((await readDatabase(root, p)).rows[0].values).toMatchObject({ title: 'Viết test', points: 5, done: true, status: 'Đang làm' })
  })
  it('rejects invalid values and unknown columns', async () => {
    const p = await createDatabase(root, schema)
    const r = await addRow(root, p)
    await expect(updateCell(root, p, r.id, 'points', 'abc')).rejects.toThrow()
    await expect(updateCell(root, p, r.id, 'status', 'Khác')).rejects.toThrow()
    await expect(updateCell(root, p, r.id, 'nope', 1)).rejects.toThrow()
    await expect(updateCell(root, p, '../x', 'title', 'a')).rejects.toThrow()
  })
  it('moves deleted rows to .workspace/trash', async () => {
    const p = await createDatabase(root, schema)
    const r = await addRow(root, p)
    await deleteRow(root, p, r.id)
    expect((await readDatabase(root, p)).rows).toHaveLength(0)
    expect(readdirSync(join(root, '.workspace', 'trash'))).toHaveLength(2) // the row + its sidecar
  })
  it('database folders do not show up as page folders', async () => {
    await createDatabase(root, schema)
    expect(await listPages(root)).toEqual([])
  })
})

describe('updateSchema', () => {
  it('adds, renames and removes columns without touching row files', async () => {
    const { updateSchema } = await import('./databases')
    const p = await createDatabase(root, schema)
    const r = await addRow(root, p)
    await updateCell(root, p, r.id, 'title', 'Giữ lại')
    const cols = [
      { id: 'title', name: 'Tiêu đề', type: 'text' as const },
      { id: 'tags', name: 'Thẻ', type: 'select' as const, options: [' x ', 'x', 'y', ''] }
    ]
    const next = await updateSchema(root, p, cols)
    expect(next.name).toBe('Công việc')
    expect(next.columns[1].options).toEqual(['x', 'y'])
    const db = await readDatabase(root, p)
    expect(db.schema.columns.map((c) => c.name)).toEqual(['Tiêu đề', 'Thẻ'])
    // the removed "done" column's value is still in the file
    expect(readFileSync(join(root, p, `${r.id}.md`), 'utf8')).toContain('done: false')
    expect(db.rows[0].values.title).toBe('Giữ lại')
  })
  it('rejects empty names, duplicate ids and bad types', async () => {
    const { updateSchema } = await import('./databases')
    const p = await createDatabase(root, schema)
    await expect(updateSchema(root, p, [{ id: 'a', name: ' ', type: 'text' }])).rejects.toThrow()
    await expect(updateSchema(root, p, [{ id: 'a', name: 'a', type: 'text' }, { id: 'a', name: 'b', type: 'text' }])).rejects.toThrow()
    await expect(updateSchema(root, p, [{ id: 'a', name: 'a', type: 'bogus' as never }])).rejects.toThrow()
    expect((await readDatabase(root, p)).schema.columns).toHaveLength(4)
  })
})

describe('row file naming', () => {
  it('title naming renames a row-xxxx file once the first text column gets a value', async () => {
    const p = await createDatabase(root, schema)
    const r = await addRow(root, p)
    const id = await updateCell(root, p, r.id, 'title', 'Viết báo cáo', 'title')
    expect(id).toBe('Viết báo cáo')
    const r2 = await addRow(root, p)
    expect(await updateCell(root, p, r2.id, 'title', 'Viết báo cáo', 'title')).toBe('Viết báo cáo 2')
    expect((await readDatabase(root, p)).rows.map((x) => x.id).sort()).toEqual(['Viết báo cáo', 'Viết báo cáo 2'])
  })
  it('id naming (default) and other columns leave the file name alone', async () => {
    const p = await createDatabase(root, schema)
    const r = await addRow(root, p)
    expect(await updateCell(root, p, r.id, 'title', 'A')).toBe(r.id)
    expect(await updateCell(root, p, r.id, 'points', '3', 'title')).toBe(r.id)
  })
})

describe('row id safety', () => {
  it('rejects ids that could leave the folder', async () => {
    const p = await createDatabase(root, schema)
    for (const bad of ['..', '../x', '..\\x', 'a/b', 'a\\b', '.hidden', 'x.', ' x', 'a\u0001b']) {
      await expect(updateCell(root, p, bad, 'title', 'v')).rejects.toThrow()
    }
  })
})

describe('option colours', () => {
  it('keeps colours of existing options only, drops unknown colours, and clears them for other types', async () => {
    const p = await createDatabase(root, schema)
    const cols: Column[] = [
      { id: 'title', name: 'Tên', type: 'text' },
      { id: 'status', name: 'Trạng thái', type: 'select' as const, options: ['Mới', 'Xong'], optionColors: { Mới: 'blue', Xong: 'neon', Cũ: 'red' } },
      { id: 'n', name: 'N', type: 'number', optionColors: { a: 'red' } }
    ]
    const s = await updateSchema(root, p, cols)
    expect(s.columns[1].optionColors).toEqual({ Mới: 'blue' })
    expect(s.columns[2].optionColors).toBeUndefined()
  })
})
