import { describe, it, expect, beforeEach } from 'vitest'
import { mkdtempSync, existsSync, readFileSync, mkdirSync, writeFileSync, renameSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { writePage, listPages, readPage } from './workspace'
import { createDatabase } from './databases'
import { moveHistory } from './history'
import { renameEntry, duplicatePage, setPageIcon, setDatabaseIcon, renameDatabase, listDatabasesWithIcons, createFolder, checkName, rewriteLinks, relinkPending } from './pageOps'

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

describe('rewriteLinks', () => {
  it('updates wiki, markdown and database links after a rename', async () => {
    const root = mkdtempSync(join(tmpdir(), 'relink-'))
    mkdirSync(join(root, 'Notes', 'Sub'), { recursive: true })
    mkdirSync(join(root, 'Tasks'), { recursive: true })
    writeFileSync(join(root, 'Notes', 'New.md'), 'x')
    writeFileSync(join(root, 'Home.md'), 'See [[Old]] and [[Old|alias]] and [t](Notes/Old.md#h) and ![img](Notes/Old.md) and [[Other]]\n')
    writeFileSync(join(root, 'Notes', 'Sub', 'Deep.md'), '[up](../Old.md) [db](../../Tasks)\n')
    const changed = await rewriteLinks(root, 'Notes/Old.md', 'Notes/New.md')
    expect(changed.sort()).toEqual(['Home.md', 'Notes/Sub/Deep.md'])
    expect(readFileSync(join(root, 'Home.md'), 'utf8')).toBe('See [[New]] and [[New|alias]] and [t](Notes/New.md#h) and ![img](Notes/New.md) and [[Other]]\n')
    expect(readFileSync(join(root, 'Notes', 'Sub', 'Deep.md'), 'utf8')).toBe('[up](../New.md) [db](../../Tasks)\n')
    renameSync(join(root, 'Tasks'), join(root, 'Việc'))
    await rewriteLinks(root, 'Tasks', 'Việc')
    expect(readFileSync(join(root, 'Notes', 'Sub', 'Deep.md'), 'utf8')).toBe(`[up](../New.md) [db](../../${encodeURIComponent('Việc')})\n`)
  })

  it('remaps links into a renamed folder, including from pages inside it', async () => {
    const root = mkdtempSync(join(tmpdir(), 'relink-'))
    mkdirSync(join(root, 'B'), { recursive: true })
    writeFileSync(join(root, 'B', 'P.md'), '[me](P.md) [[A/P]]\n')
    writeFileSync(join(root, 'Home.md'), '[p](A/P.md) [[A/P]]\n')
    await rewriteLinks(root, 'A', 'B')
    expect(readFileSync(join(root, 'Home.md'), 'utf8')).toBe('[p](B/P.md) [[B/P]]\n')
    expect(readFileSync(join(root, 'B', 'P.md'), 'utf8')).toBe('[me](P.md) [[B/P]]\n')
  })
})

describe('rename safety', () => {
  it('leaves links inside code alone and keeps a short link only while it is unambiguous', async () => {
    mkdirSync(join(root, 'Notes'), { recursive: true })
    writeFileSync(join(root, 'Notes', 'New.md'), 'x')
    writeFileSync(join(root, 'New.md'), 'another page')
    writeFileSync(join(root, 'Home.md'), 'Real [[Old]] `[[Old]]`\n\n```\n[[Old]] [a](Notes/Old.md)\n```\n')
    await rewriteLinks(root, 'Notes/Old.md', 'Notes/New.md')
    expect(readFileSync(join(root, 'Home.md'), 'utf8')).toBe('Real [[Notes/New]] `[[Old]]`\n\n```\n[[Old]] [a](Notes/Old.md)\n```\n')
  })

  it('moves image references into a renamed folder', async () => {
    mkdirSync(join(root, 'Renamed', 'images'), { recursive: true })
    writeFileSync(join(root, 'Home.md'), '![photo](Imported/images/photo.png)\n')
    await rewriteLinks(root, 'Imported', 'Renamed')
    expect(readFileSync(join(root, 'Home.md'), 'utf8')).toBe('![photo](Renamed/images/photo.png)\n')
  })

  it('moves version history with a renamed page or folder', async () => {
    const h = join(root, '.workspace', 'history')
    mkdirSync(join(h, 'A__P'), { recursive: true })
    mkdirSync(join(h, 'Solo'), { recursive: true })
    mkdirSync(join(h, 'A__Standalone'), { recursive: true }) // a root page "A__Standalone.md", not inside A
    writeFileSync(join(root, 'A__Standalone.md'), 'x')
    mkdirSync(join(root, 'B'))
    writeFileSync(join(root, 'B', 'P.md'), 'moved')
    writeFileSync(join(root, 'Duo.md'), 'moved')
    await moveHistory(root, 'A', 'B')
    await moveHistory(root, 'Solo.md', 'Duo.md')
    expect(existsSync(join(h, 'B__P'))).toBe(true)
    expect(existsSync(join(h, 'Duo'))).toBe(true)
    expect(existsSync(join(h, 'A__Standalone'))).toBe(true)
  })

  it('keeps a markdown link title when rewriting', async () => {
    writeFileSync(join(root, 'New.md'), 'x')
    writeFileSync(join(root, 'Home.md'), `[t](Old.md "A title") [u](Old.md 'x')\n`)
    await rewriteLinks(root, 'Old.md', 'New.md')
    expect(readFileSync(join(root, 'Home.md'), 'utf8')).toBe(`[t](New.md "A title") [u](New.md 'x')\n`)
  })

  it('refuses a rename onto another existing page', async () => {
    writeFileSync(join(root, 'Foo.md'), 'foo')
    writeFileSync(join(root, 'Bar.md'), 'bar')
    await expect(renameEntry(root, 'Foo.md', 'Bar')).rejects.toThrow()
    expect(await renameEntry(root, 'Foo.md', 'foo')).toBe('foo.md')
  })
})

describe('wiki targets ignore database rows', () => {
  it('resolves [[Old]] to the page, not a row with the same name', async () => {
    mkdirSync(join(root, 'Notes'), { recursive: true })
    mkdirSync(join(root, 'A'), { recursive: true })
    writeFileSync(join(root, 'A', 'schema.json'), '{"name":"A","columns":[]}')
    writeFileSync(join(root, 'A', 'Old.md'), 'row')
    writeFileSync(join(root, 'Notes', 'New.md'), 'x')
    writeFileSync(join(root, 'Home.md'), '[[Old]]\n')
    await rewriteLinks(root, 'Notes/Old.md', 'Notes/New.md')
    expect(readFileSync(join(root, 'Home.md'), 'utf8')).toBe('[[New]]\n')
  })
})

describe('other links keep their target', () => {
  it('qualifies a link the renamed page would otherwise capture', async () => {
    mkdirSync(join(root, 'Notes'), { recursive: true })
    writeFileSync(join(root, 'Notes', 'New.md'), 'x')
    writeFileSync(join(root, 'New.md'), 'renamed from Old')
    writeFileSync(join(root, 'Home.md'), '[[New]]\n')
    await rewriteLinks(root, 'Old.md', 'New.md')
    expect(readFileSync(join(root, 'Home.md'), 'utf8')).toBe('[[Notes/New]]\n')
  })
})

describe('rewrite edge cases', () => {
  it('keeps escaped image paths valid and frontmatter untouched', async () => {
    mkdirSync(join(root, 'B'))
    writeFileSync(join(root, "O'Brien.md"), 'x')
    writeFileSync(join(root, 'Home.md'), "---\nrelated: '[[Old]]'\n---\n" + String.raw`![photo](A/a\(1\).png) [[Old]]` + '\n')
    await rewriteLinks(root, 'A', 'B')
    await rewriteLinks(root, 'Old.md', "O'Brien.md")
    expect(readFileSync(join(root, 'Home.md'), 'utf8')).toBe("---\nrelated: '[[Old]]'\n---\n" + String.raw`![photo](B/a\(1\).png) [[O'Brien]]` + '\n')
  })
  it('lists databases even when one schema is damaged', async () => {
    await createDatabase(root, { name: 'Good', columns: [{ id: 'title', name: 'Tên', type: 'text' }] } as never)
    mkdirSync(join(root, 'Bad'))
    writeFileSync(join(root, 'Bad', 'schema.json'), '{ broken')
    expect((await listDatabasesWithIcons(root)).map((d) => d.path).sort()).toEqual(['Bad', 'Good'])
  })
})

describe('code inside link labels, and text typed during a rename', () => {
  it('rewrites a link whose label is inline code', async () => {
    writeFileSync(join(root, 'New.md'), 'x')
    writeFileSync(join(root, 'Home.md'), '[`API`](Old.md) and `[[Old]]`\n')
    await rewriteLinks(root, 'Old.md', 'New.md')
    expect(readFileSync(join(root, 'Home.md'), 'utf8')).toBe('[`API`](New.md) and `[[Old]]`\n')
  })
  it('relinks text the editor still holds', async () => {
    writeFileSync(join(root, 'New.md'), 'x')
    expect(await relinkPending(root, 'Old.md', 'New.md', 'New.md', 'self [[Old]] and [a](Old.md)')).toBe('self [[New]] and [a](New.md)')
  })
})
