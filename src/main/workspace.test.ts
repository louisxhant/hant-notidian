import { describe, it, expect, beforeEach } from 'vitest'
import { mkdtempSync, existsSync, readdirSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { listPages, readPage, writePage, createPage, safeJoin } from './workspace'

let root: string
beforeEach(() => { root = mkdtempSync(join(tmpdir(), 'ws-')) })

describe('workspace', () => {
  it('writes and reads frontmatter + body', async () => {
    await writePage(root, 'Dự án/Trang.md', { status: 'draft' }, 'xin chào\n')
    const p = await readPage(root, 'Dự án/Trang.md')
    expect(p.data).toEqual({ status: 'draft' })
    expect(p.body.trim()).toBe('xin chào')
  })
  it('leaves no temp files after write', async () => {
    await writePage(root, 'a.md', {}, 'x')
    expect(readdirSync(root)).toEqual(['a.md'])
  })
  it('lists folders first, ignores dot dirs and assets', async () => {
    await writePage(root, 'b.md', {}, '')
    await writePage(root, 'dir/c.md', {}, '')
    await writePage(root, '.workspace/x.md', {}, '')
    await writePage(root, 'assets/y.md', {}, '')
    const tree = await listPages(root)
    expect(tree.map((n) => n.path)).toEqual(['dir', 'b.md'])
    expect(tree[0].children![0].name).toBe('c')
  })
  it('rejects path traversal', () => {
    expect(() => safeJoin(root, '../evil.md')).toThrow()
  })
  it('createPage refuses to overwrite', async () => {
    await createPage(root, 'n.md')
    expect(existsSync(join(root, 'n.md'))).toBe(true)
    await expect(createPage(root, 'n.md')).rejects.toThrow()
  })
})
