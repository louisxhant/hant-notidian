import { describe, it, expect, beforeEach } from 'vitest'
import { mkdtempSync, existsSync, readFileSync, mkdirSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { writePage, listPages, readPage } from './workspace'
import { createDatabase } from './databases'
import { renameEntry, duplicatePage, setPageIcon, setDatabaseIcon, renameDatabase, listDatabasesWithIcons, createFolder, checkName } from './pageOps'

let root: string
beforeEach(() => { root = mkdtempSync(join(tmpdir(), 'ops-')) })

describe('page operations', () => {
  it('renames a page and a folder, refusing clashes and bad names', async () => {
    await writePage(root, 'Thư mục/A.md', {}, 'a')
    await writePage(root, 'Thư mục/B.md', {}, 'b')
    expect(await renameEntry(root, 'Thư mục/A.md', 'Trang mới')).toBe('Thư mục/Trang mới.md')
    await expect(renameEntry(root, 'Thư mục/B.md', 'Trang mới')).rejects.toThrow()
    await expect(renameEntry(root, 'Thư mục/B.md', 'a/b')).rejects.toThrow()
    expect(await renameEntry(root, 'Thư mục', 'Dự án')).toBe('Dự án')
    expect(existsSync(join(root, 'Dự án', 'Trang mới.md'))).toBe(true)
    expect(() => checkName(' . ')).toThrow()
  })
  it('duplicates a page without its comment id, never overwriting', async () => {
    await writePage(root, 'A.md', { id: 'p1', icon: '🚀' }, '# A\n')
    expect(await duplicatePage(root, 'A.md')).toBe('A (bản sao).md')
    expect(await duplicatePage(root, 'A.md')).toBe('A (bản sao 2).md')
    const copy = await readPage(root, 'A (bản sao).md')
    expect(copy.data).toEqual({ icon: '🚀' })
    expect(copy.body).toContain('# A')
  })
  it('stores a page icon in frontmatter and shows it in the page list', async () => {
    await writePage(root, 'A.md', {}, 'nội dung\n')
    await setPageIcon(root, 'A.md', '📌')
    expect((await listPages(root))[0]).toMatchObject({ name: 'A', icon: '📌' })
    await setPageIcon(root, 'A.md', '')
    expect((await listPages(root))[0].icon).toBeUndefined()
    expect(readFileSync(join(root, 'A.md'), 'utf8')).toBe('nội dung\n')
    await expect(setPageIcon(root, 'A.md', 'quá dài để làm icon')).rejects.toThrow()
  })
  it('database icon and rename live in schema.json', async () => {
    const p = await createDatabase(root, { name: 'Việc', columns: [{ id: 'title', name: 'Tên', type: 'text' }] })
    await setDatabaseIcon(root, p, '✅')
    expect(await listDatabasesWithIcons(root)).toEqual([{ path: 'Việc', name: 'Việc', icon: '✅' }])
    const to = await renameDatabase(root, p, 'Công việc')
    expect(to).toBe('Công việc')
    const schema = JSON.parse(readFileSync(join(root, to, 'schema.json'), 'utf8'))
    expect(schema).toMatchObject({ name: 'Công việc', icon: '✅' })
  })
  it('creates folders once', async () => {
    mkdirSync(join(root, 'A'))
    expect(await createFolder(root, 'A/B')).toBe('A/B')
    await expect(createFolder(root, 'A/B')).rejects.toThrow()
  })
})
