import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { mkdtempSync, utimesSync, rmSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { writePage } from './workspace'
import { SearchIndex, toMatch } from './search'

let root: string
let idx: SearchIndex
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'sr-'))
  idx = new SearchIndex(':memory:')
})
afterEach(() => idx.close())

describe('toMatch', () => {
  it('quotes words and strips FTS syntax', () => {
    expect(toMatch('foo "bar" AND* (x)')).toBe('"foo"* "bar"* "AND"* "x"*')
    expect(toMatch('   ')).toBe('')
  })
})

describe('SearchIndex', () => {
  it('finds by body, title and ignores diacritics', async () => {
    await writePage(root, 'Kiến trúc.md', {}, '# Kiến trúc hệ thống\nDữ liệu đồng bộ qua OneDrive\n')
    await writePage(root, 'Họp.md', {}, '# Biên bản họp\nChốt kế hoạch\n')
    await idx.reindex(root)
    expect(idx.search('onedrive').map((h) => h.path)).toEqual(['Kiến trúc.md'])
    expect(idx.search('kien truc')[0].title).toBe('Kiến trúc hệ thống')
    expect(idx.search('ke hoa')[0].path).toBe('Họp.md')
    expect(idx.search('khongco')).toEqual([])
  })
  it('indexes database rows by their properties', async () => {
    await writePage(root, 'DB/row-1.md', { title: 'Sửa lỗi đăng nhập' }, '')
    await idx.reindex(root)
    expect(idx.search('dang nhap')[0].path).toBe('DB/row-1.md')
  })
  it('is incremental and drops removed files', async () => {
    await writePage(root, 'a.md', {}, 'alpha')
    await writePage(root, 'b.md', {}, 'beta')
    expect(await idx.reindex(root)).toEqual({ indexed: 2, removed: 0 })
    expect(await idx.reindex(root)).toEqual({ indexed: 0, removed: 0 })
    await writePage(root, 'a.md', {}, 'gamma')
    const t = new Date(Date.now() + 5000)
    utimesSync(join(root, 'a.md'), t, t)
    rmSync(join(root, 'b.md'))
    expect(await idx.reindex(root)).toEqual({ indexed: 1, removed: 1 })
    expect(idx.search('gamma')).toHaveLength(1)
    expect(idx.search('alpha')).toHaveLength(0)
    expect(idx.search('beta')).toHaveLength(0)
  })
  it('skips .workspace and assets', async () => {
    await writePage(root, '.workspace/x.md', {}, 'secret')
    await writePage(root, 'assets/y.md', {}, 'secret')
    await idx.reindex(root)
    expect(idx.search('secret')).toEqual([])
  })
  it('does not crash on odd input', async () => {
    await writePage(root, 'a.md', {}, 'hello')
    await idx.reindex(root)
    expect(() => idx.search('"unterminated AND ( OR *')).not.toThrow()
  })
})
