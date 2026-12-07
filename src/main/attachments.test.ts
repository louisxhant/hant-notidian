import { describe, it, expect, beforeEach } from 'vitest'
import { mkdtempSync, readFileSync, readdirSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { writePage } from './workspace'
import { writeConfig } from './config'
import { saveAttachment, safeFileName, backlinks, MAX_BYTES } from './attachments'

let root: string
beforeEach(() => { root = mkdtempSync(join(tmpdir(), 'at-')) })
const bytes = (s: string) => new TextEncoder().encode(s)

describe('safeFileName', () => {
  it('strips folders and odd characters but keeps Vietnamese', () => {
    expect(safeFileName('../../Ảnh đẹp?.png')).toBe('Ảnh đẹp_.png')
    expect(safeFileName('C:\\x\\y.png')).toBe('y.png')
    expect(safeFileName('...')).toBe('tep')
  })
})

describe('saveAttachment', () => {
  it('writes into the configured folder with a href relative to the page', async () => {
    const a = await saveAttachment(root, 'Dự án/Trang.md', 'a b.png', bytes('x'))
    expect(a).toMatchObject({ path: 'assets/a b.png', href: '../assets/a%20b.png', image: true })
    expect(readFileSync(join(root, 'assets', 'a b.png'), 'utf8')).toBe('x')
  })
  it('honours a custom attachments folder', async () => {
    await writeConfig(root, { attachments: 'files' })
    const a = await saveAttachment(root, 'P.md', 'd.pdf', bytes('%PDF'))
    expect(a.path).toBe('files/d.pdf')
    expect(a.image).toBe(false)
  })
  it('never overwrites an existing file', async () => {
    await saveAttachment(root, 'P.md', 'a.png', bytes('1'))
    const b = await saveAttachment(root, 'P.md', 'a.png', bytes('2'))
    expect(b.name).toBe('a-2.png')
    expect(readFileSync(join(root, 'assets', 'a.png'), 'utf8')).toBe('1')
  })
  it('rejects unsupported types and oversize files', async () => {
    await expect(saveAttachment(root, 'P.md', 'run.exe', bytes('x'))).rejects.toThrow()
    await expect(saveAttachment(root, 'P.md', 'noext', bytes('x'))).rejects.toThrow()
    await expect(saveAttachment(root, 'P.md', 'a.png', new Uint8Array(MAX_BYTES + 1))).rejects.toThrow()
    expect(readdirSync(root)).not.toContain('assets')
  })
})

describe('backlinks', () => {
  it('finds wiki and relative markdown links, not self or unrelated', async () => {
    await writePage(root, 'Kiến trúc.md', {}, 'đích')
    await writePage(root, 'A.md', {}, 'xem [[kien truc]]')
    await writePage(root, 'd/B.md', {}, 'xem [kiến trúc](../Ki%E1%BA%BFn%20tr%C3%BAc.md)')
    await writePage(root, 'C.md', {}, 'không liên quan [[Khác]]')
    await writePage(root, 'Kiến trúc.md', {}, 'tự liên kết [[Kiến trúc]]')
    const b = await backlinks(root, 'Kiến trúc.md')
    expect(b.map((x) => x.path)).toEqual(['A.md', 'd/B.md'])
  })
})
