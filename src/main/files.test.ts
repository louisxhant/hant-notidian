import { describe, it, expect } from 'vitest'
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { listTree, readText, writeText, createFile, moveEntry, fileKind } from './files'
import { moveToTrash, listTrash, restore } from './trash'
import { NOT_OPENABLE } from './core'

const tmp = () => mkdtempSync(join(tmpdir(), 'files-'))

function workspace(): string {
  const root = tmp()
  mkdirSync(join(root, 'Dự án/Con'), { recursive: true })
  mkdirSync(join(root, '.workspace'))
  mkdirSync(join(root, 'Sổ'))
  writeFileSync(join(root, 'Sổ/schema.json'), '{"name":"Sổ","columns":[]}')
  writeFileSync(join(root, 'index.md'), '---\nicon: 🏠\n---\n# Trang chủ\n')
  writeFileSync(join(root, 'Dự án/ghi chú.txt'), 'xin chào')
  writeFileSync(join(root, 'Dự án/ảnh.png'), Buffer.from('89504e470d0a1a0a00', 'hex'))
  writeFileSync(join(root, 'Dự án/Con/a.md'), '# A\n')
  writeFileSync(join(root, '.hidden'), 'x')
  return root
}

describe('sidebar files', () => {
  it('lists every file, not only pages, without hidden entries or databases', async () => {
    const t = await listTree(workspace())
    expect(t.map((n) => n.name)).toEqual(['Dự án', 'index'])
    expect(t[1]).toMatchObject({ path: 'index.md', kind: 'page', icon: '🏠' })
    const kids = t[0].children!
    expect(kids.map((n) => [n.name, n.kind ?? 'dir'])).toEqual([['Con', 'dir'], ['ảnh.png', 'file'], ['ghi chú.txt', 'text']])
  })
  it('tells pages, text and other files apart', () => {
    expect(fileKind('a.MD')).toBe('page')
    expect(fileKind('data.json')).toBe('text')
    expect(fileKind('report.pdf')).toBe('file')
  })
  it('reads and writes text files, and refuses binary ones', async () => {
    const root = workspace()
    expect(await readText(root, 'Dự án/ghi chú.txt')).toBe('xin chào')
    expect(await readText(root, 'Dự án/ảnh.png')).toBeNull()
    await writeText(root, 'Dự án/ghi chú.txt', 'đã sửa\n')
    expect(readFileSync(join(root, 'Dự án/ghi chú.txt'), 'utf8')).toBe('đã sửa\n')
    await expect(writeText(root, 'index.md', 'x')).rejects.toThrow()
    await expect(readText(root, '../x.txt')).rejects.toThrow(/ngoài workspace/)
  })
  it('creates an empty file and never overwrites one', async () => {
    const root = workspace()
    expect(await createFile(root, 'Dự án/mới.csv')).toBe('Dự án/mới.csv')
    expect(readFileSync(join(root, 'Dự án/mới.csv'), 'utf8')).toBe('')
    await expect(createFile(root, 'Dự án/mới.csv')).rejects.toThrow(/cùng tên/)
    await expect(createFile(root, 'Dự án/a:b.txt')).rejects.toThrow()
  })
  it('moves files and folders, refusing a folder into itself or its subfolder', async () => {
    const root = workspace()
    expect(await moveEntry(root, 'Dự án/ảnh.png', 'Dự án/Con')).toBe('Dự án/Con/ảnh.png')
    expect(existsSync(join(root, 'Dự án/Con/ảnh.png'))).toBe(true)
    await expect(moveEntry(root, 'Dự án', 'Dự án')).rejects.toThrow(/chính nó/)
    await expect(moveEntry(root, 'Dự án', 'Dự án/Con')).rejects.toThrow(/chính nó/)
    await expect(moveEntry(root, 'index.md', 'Sổ')).rejects.toThrow(/database/)
    await expect(moveEntry(root, 'index.md', 'Không có')).rejects.toThrow(/không tồn tại/)
    expect(await moveEntry(root, 'Dự án/Con', '')).toBe('Con')
    expect(existsSync(join(root, 'Con/a.md'))).toBe(true)
    writeFileSync(join(root, 'Dự án/index.md'), 'x')
    await expect(moveEntry(root, 'Dự án/index.md', '')).rejects.toThrow(/Đã có/)
  })
  it('restores a trashed file beside a taken name with its extension kept', async () => {
    const root = workspace()
    await moveToTrash(root, 'Dự án/ảnh.png')
    writeFileSync(join(root, 'Dự án/ảnh.png'), 'mới')
    const [e] = await listTrash(root)
    expect(await restore(root, e.id)).toBe('Dự án/ảnh(khôi phục).png')
  })
  it('never opens programs or scripts with the system app', () => {
    for (const f of ['a.exe', 'b.BAT', 'c.ps1', 'd.lnk', 'e.html']) expect(NOT_OPENABLE.test(f), f).toBe(true)
    for (const f of ['a.pdf', 'b.png', 'c.docx', 'd.mp4', 'e.txt']) expect(NOT_OPENABLE.test(f), f).toBe(false)
  })
})
