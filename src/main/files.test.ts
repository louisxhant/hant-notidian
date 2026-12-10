import { describe, it, expect } from 'vitest'
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, utimesSync, chmodSync, statSync, symlinkSync, readdirSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { listTree, readText, writeText, createFile, moveEntry, copyEntry, fileKind } from './files'
import { moveToTrash, listTrash, restore, purge, purgeExpired } from './trash'
import { renameEntry, rewriteLinks, relinkProps } from './pageOps'
import matter from 'gray-matter'
import { setCloudDeps } from './cloudfiles'
import { createPage } from './workspace'
import { keepRowCreatedTime } from './rowtimes'
import { OPENABLE } from './core'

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
    expect(fileKind('a.md')).toBe('page')
    expect(fileKind('a.MD')).toBe('text') // only lowercase .md is a page, as for rename and links
    expect(fileKind('data.json')).toBe('text')
    expect(fileKind('report.pdf')).toBe('file')
  })
  it('reads and writes text files, and refuses binary ones', async () => {
    const root = workspace()
    const f = await readText(root, 'Dự án/ghi chú.txt')
    expect(f?.text).toBe('xin chào')
    expect(await readText(root, 'Dự án/ảnh.png')).toBeNull()
    // not UTF-8 (even with a real U+FFFD in it): not opened as text, so a save cannot replace its bytes
    writeFileSync(join(root, 'Dự án/cũ.csv'), Buffer.concat([Buffer.from('\uFFFD;', 'utf8'), Buffer.from([0xe0, 0x41])]))
    expect(await readText(root, 'Dự án/cũ.csv')).toBeNull()
    const m = await writeText(root, 'Dự án/ghi chú.txt', 'đã sửa\n', f!.mtime)
    expect(typeof m).toBe('number')
    expect(readFileSync(join(root, 'Dự án/ghi chú.txt'), 'utf8')).toBe('đã sửa\n')
    await expect(writeText(root, 'index.md', 'x')).rejects.toThrow()
    await expect(readText(root, '../x.txt')).rejects.toThrow(/ngoài workspace/)
  })
  it('never overwrites a version changed on disk since it was read, unless told to', async () => {
    const root = workspace()
    const file = join(root, 'Dự án/ghi chú.txt')
    const f = (await readText(root, 'Dự án/ghi chú.txt'))!
    writeFileSync(file, 'từ máy khác')
    utimesSync(file, new Date(), new Date(Date.now() + 5000))
    await expect(writeText(root, 'Dự án/ghi chú.txt', 'của tôi', f.mtime)).rejects.toThrow(/CHANGED_ON_DISK/)
    expect(readFileSync(file, 'utf8')).toBe('từ máy khác')
    await writeText(root, 'Dự án/ghi chú.txt', 'của tôi', f.mtime, true)
    expect(readFileSync(file, 'utf8')).toBe('của tôi')
  })
  it('gives a file back its BOM and CRLF line endings', async () => {
    const root = workspace()
    const file = join(root, 'Dự án/excel.csv')
    writeFileSync(file, Buffer.from('\uFEFFtên;số\r\nAn;1\r\n', 'utf8'))
    const f = (await readText(root, 'Dự án/excel.csv'))!
    expect(f).toMatchObject({ text: 'tên;số\nAn;1\n', bom: true, crlf: true })
    await writeText(root, 'Dự án/excel.csv', 'tên;số\nAn;2\n', f.mtime, false, { bom: f.bom, crlf: f.crlf })
    expect(readFileSync(file)).toEqual(Buffer.from('\uFEFFtên;số\r\nAn;2\r\n', 'utf8'))
    const plain = (await readText(root, 'Dự án/ghi chú.txt'))!
    expect(plain).toMatchObject({ bom: false, crlf: false })
  })
  it('never names a folder .md (it would pass for a page)', async () => {
    const root = workspace()
    expect(await renameEntry(root, 'Dự án', 'Ghi chú.md')).toBe('Ghi chú')
  })
  it('keeps a file\'s permissions when saving it and leaves no temp file', async () => {
    const root = workspace()
    const file = join(root, 'Dự án/deploy.sh')
    writeFileSync(file, 'echo 1\n')
    chmodSync(file, 0o750)
    const f = (await readText(root, 'Dự án/deploy.sh'))!
    await writeText(root, 'Dự án/deploy.sh', 'echo 2\n', f.mtime)
    expect(statSync(file).mode & 0o777).toBe(0o750)
    expect(readdirSync(join(root, 'Dự án')).filter((n) => n.endsWith('.tmp'))).toEqual([])
  })
  it('never reads or writes through a link that leaves the workspace', async () => {
    const root = workspace()
    const outside = mkdtempSync(join(tmpdir(), 'out-'))
    writeFileSync(join(outside, 'secret.txt'), 'bí mật')
    symlinkSync(join(outside, 'secret.txt'), join(root, 'link.txt'))
    await expect(readText(root, 'link.txt')).rejects.toThrow(/ngoài workspace/)
    await expect(writeText(root, 'link.txt', 'x')).rejects.toThrow(/ngoài workspace/)
    expect(readFileSync(join(outside, 'secret.txt'), 'utf8')).toBe('bí mật')
  })
  it('only shows a file with mixed line endings: saving it from the editor would change other lines', async () => {
    const root = workspace()
    writeFileSync(join(root, 'mix.log'), 'a\r\nb\nc\r\n')
    expect(await readText(root, 'mix.log')).toMatchObject({ text: 'a\nb\nc\n', readOnly: expect.stringMatching(/lẫn lộn/) })
    writeFileSync(join(root, 'mac.txt'), 'a\rb')
    expect((await readText(root, 'mac.txt'))?.readOnly).toBeTruthy()
    writeFileSync(join(root, 'lf.txt'), 'a\nb\n')
    expect((await readText(root, 'lf.txt'))?.readOnly).toBeUndefined()
  })
  it('does not send the text again while the file keeps the mtime it was read with', async () => {
    const root = workspace()
    const f = (await readText(root, 'Dự án/ghi chú.txt'))!
    expect(await readText(root, 'Dự án/ghi chú.txt', f.mtime)).toEqual({ unchanged: true, mtime: f.mtime })
    utimesSync(join(root, 'Dự án/ghi chú.txt'), new Date(), new Date(Date.now() + 5000))
    expect(await readText(root, 'Dự án/ghi chú.txt', f.mtime)).toMatchObject({ text: 'xin chào' })
    expect(await readText(root, 'Dự án/ghi chú.txt', null)).toMatchObject({ text: 'xin chào' })
  })
  it('copies a file or folder, never overwriting: a taken name gets (2), (3)', async () => {
    const root = workspace()
    mkdirSync(join(root, 'Lưu trữ'))
    writeFileSync(join(root, 'Dự án/Con/a.md'), 'A')
    expect(await copyEntry(root, 'Dự án/Con/a.md', 'Lưu trữ')).toBe('Lưu trữ/a.md')
    expect(await copyEntry(root, 'Dự án/Con/a.md', 'Lưu trữ')).toBe('Lưu trữ/a (2).md')
    expect(await copyEntry(root, 'Dự án/Con/a.md', 'Dự án/Con')).toBe('Dự án/Con/a (2).md')
    expect(readFileSync(join(root, 'Dự án/Con/a.md'), 'utf8')).toBe('A')
    expect(await copyEntry(root, 'Dự án/Con', '')).toBe('Con')
    expect(readFileSync(join(root, 'Con/a.md'), 'utf8')).toBe('A')
    await expect(copyEntry(root, 'Dự án', 'Dự án/Con')).rejects.toThrow()
    await expect(copyEntry(root, '', 'Lưu trữ')).rejects.toThrow()
  })
  it('moving or renaming a folder leaves links that still work exactly as written', async () => {
    const root = workspace()
    mkdirSync(join(root, 'Lưu trữ'))
    writeFileSync(join(root, 'Dự án/Con/ảnh.png'), 'png')
    writeFileSync(join(root, 'Dự án/Con/a.md'), '[a](ảnh.png) [b](./c.md) ![i](<ảnh.png>) [x](../ghi%20chú.txt)\n')
    const to = await moveEntry(root, 'Dự án/Con', 'Lưu trữ')
    await rewriteLinks(root, 'Dự án/Con', to)
    expect(readFileSync(join(root, 'Lưu trữ/Con/a.md'), 'utf8')).toBe('[a](ảnh.png) [b](./c.md) ![i](<ảnh.png>) [x](../../D%E1%BB%B1%20%C3%A1n/ghi%20ch%C3%BA.txt)\n')
  })
  it('a hand-written "files" cell (./assets/a.png, assets\\b.png) follows a move too', async () => {
    const root = workspace()
    writeFileSync(join(root, 'Sổ/schema.json'), JSON.stringify({ name: 'Sổ', columns: [{ id: 'title', type: 'text' }, { id: 'f', type: 'files' }] }))
    writeFileSync(join(root, 'Sổ/r1.md'), '---\ntitle: Một\nf:\n  - ./assets/a.png\n  - assets\\b.png\n---\n')
    expect(await relinkProps(root, 'assets', 'media')).toEqual(['Sổ/r1.md'])
    expect(matter(readFileSync(join(root, 'Sổ/r1.md'), 'utf8'), {}).data['f']).toEqual(['media/a.png', 'media/b.png'])
  })
  it('shows the user\'s own .tmp files, hiding only the app\'s writes in progress', async () => {
    const root = workspace()
    writeFileSync(join(root, 'nháp.tmp'), 'x')
    writeFileSync(join(root, 'index.md.4242.tmp'), 'x')
    writeFileSync(join(root, 'backup.2024.tmp'), 'x') // no backup next to it: the user's own file
    expect((await listTree(root)).map((n) => n.name)).toEqual(['Dự án', 'backup.2024.tmp', 'index', 'nháp.tmp'])
  })
  it('moving a page or folder to another depth keeps the links and images inside it working', async () => {
    const root = workspace()
    mkdirSync(join(root, 'assets'))
    writeFileSync(join(root, 'assets/x.png'), 'png')
    writeFileSync(join(root, 'Dự án/b.md'), '# B\n')
    writeFileSync(join(root, 'Dự án/Con/a.md'), '# A\n\n![ảnh](../../assets/x.png) [b](../b.md) [lại](a.md#h) [web](https://x.vn)\n')
    const link = (from: string, to: string) => rewriteLinks(root, from, to)
    // a page dragged to the root
    let to = await moveEntry(root, 'Dự án/Con/a.md', '')
    await link('Dự án/Con/a.md', to)
    expect(readFileSync(join(root, 'a.md'), 'utf8')).toBe('# A\n\n![ảnh](assets/x.png) [b](D%E1%BB%B1%20%C3%A1n/b.md) [lại](a.md#h) [web](https://x.vn)\n')
    // a folder dragged one level deeper: the pages inside it follow
    mkdirSync(join(root, 'Kho'))
    writeFileSync(join(root, 'Dự án/Con/c.md'), '![](../../assets/x.png) [b](../b.md)\n')
    to = await moveEntry(root, 'Dự án/Con', 'Kho')
    await link('Dự án/Con', to)
    expect(readFileSync(join(root, 'Kho/Con/c.md'), 'utf8')).toBe('![](../../assets/x.png) [b](../../D%E1%BB%B1%20%C3%A1n/b.md)\n')
  })
  it('a cloud-only page that was moved still gets its own links rewritten; other cloud-only pages are skipped', async () => {
    const root = workspace()
    mkdirSync(join(root, 'assets'))
    writeFileSync(join(root, 'assets/x.png'), 'png')
    writeFileSync(join(root, 'Dự án/Con/a.md'), '![](../../assets/x.png)\n')
    writeFileSync(join(root, 'xa.md'), '[a](D%E1%BB%B1%20%C3%A1n/Con/a.md)\n')
    const to = await moveEntry(root, 'Dự án/Con/a.md', '')
    setCloudDeps({ platform: 'win32', stat: async () => ({ size: 10, blocks: 0 }), syncRoots: async () => [root], listPlaceholders: async () => [join(root, 'a.md'), join(root, 'xa.md')] })
    try {
      const skipped: string[] = []
      expect(await rewriteLinks(root, 'Dự án/Con/a.md', to, undefined, skipped)).toEqual(['a.md'])
      expect(readFileSync(join(root, 'a.md'), 'utf8')).toBe('![](assets/x.png)\n')
      expect(skipped).toEqual(['xa.md'])
    } finally { setCloudDeps(null) }
  })
  it('moving a page rewrites reference definitions and <angle bracket> destinations too', async () => {
    const root = workspace()
    mkdirSync(join(root, 'assets'))
    writeFileSync(join(root, 'assets/a b.png'), 'png')
    writeFileSync(join(root, 'Dự án/Con/a.md'), '![x](<../../assets/a b.png>) [r][1]\n\n[1]: ../../assets/a%20b.png "tiêu đề"\n[w]: https://x.vn\n')
    const to = await moveEntry(root, 'Dự án/Con/a.md', '')
    await rewriteLinks(root, 'Dự án/Con/a.md', to)
    expect(readFileSync(join(root, 'a.md'), 'utf8')).toBe('![x](<assets/a%20b.png>) [r][1]\n\n[1]: assets/a%20b.png "tiêu đề"\n[w]: https://x.vn\n')
  })
  it('moving a page keeps a link with a Windows backslash exactly as written', async () => {
    const root = workspace()
    mkdirSync(join(root, 'F'))
    writeFileSync(join(root, 'p.md'), '![](assets\\img.png) [a](sub\\file.txt) [b](x\\(1\\).txt)\n')
    const to = await moveEntry(root, 'p.md', 'F')
    await rewriteLinks(root, 'p.md', to)
    expect(readFileSync(join(root, 'F/p.md'), 'utf8')).toBe('![](assets\\img.png) [a](sub\\file.txt) [b](../x\\(1\\).txt)\n')
  })
  it('moving a page leaves footnotes and prose lines alone, and keeps ( ) in destinations and ?query', async () => {
    const root = workspace()
    mkdirSync(join(root, 'A'))
    writeFileSync(join(root, 'p.md'), '![](assets/anh%20(1).png) [q](b.txt?raw=1#x)\n\n[^1]: Theo sách giáo khoa.\n[Ghi chú]: nhớ làm\n')
    const to = await moveEntry(root, 'p.md', 'A')
    await rewriteLinks(root, 'p.md', to)
    expect(readFileSync(join(root, 'A/p.md'), 'utf8')).toBe('![](../assets/anh%20\\(1\\).png) [q](../b.txt?raw=1#x)\n\n[^1]: Theo sách giáo khoa.\n[Ghi chú]: nhớ làm\n')
  })
  it('moving a page leaves one-word notes that look like definitions alone', async () => {
    const root = workspace()
    mkdirSync(join(root, 'A'))
    const body = '# Việc\n[Hạn]: 12/05/2026\n[Trạng thái]: xong\n\nmở đầu\n[giữa]: đoạn\n\nxem [ảnh][a]\n\n[a]: assets/x.png\n'
    writeFileSync(join(root, 'p.md'), body)
    const to = await moveEntry(root, 'p.md', 'A')
    await rewriteLinks(root, 'p.md', to)
    expect(readFileSync(join(root, 'A/p.md'), 'utf8')).toBe(body.replace('[a]: assets/x.png', '[a]: ../assets/x.png'))
  })
  it('renaming a folder leaves footnotes in its pages alone', async () => {
    const root = workspace()
    mkdirSync(join(root, 'Kho'))
    writeFileSync(join(root, 'Kho/x.md'), 'xem[^1]\n\n[^1]: Đây là nguồn.\n')
    const to = await renameEntry(root, 'Kho', 'Lưu trữ')
    await rewriteLinks(root, 'Kho', to)
    expect(readFileSync(join(root, 'Lưu trữ/x.md'), 'utf8')).toBe('xem[^1]\n\n[^1]: Đây là nguồn.\n')
  })
  it('a page that cannot be written does not fail the move: it is reported, the others are rewritten', async () => {
    const root = workspace()
    writeFileSync(join(root, 'b.md'), '[a](D%E1%BB%B1%20%C3%A1n/Con/a.md)\n')
    writeFileSync(join(root, 'c.md'), '[a](D%E1%BB%B1%20%C3%A1n/Con/a.md)\n')
    const to = await moveEntry(root, 'Dự án/Con/a.md', '')
    const skipped: string[] = []
    const write = async (rel: string, text: string) => { if (rel === 'b.md') throw new Error('EBUSY'); writeFileSync(join(root, rel), text) }
    expect(await rewriteLinks(root, 'Dự án/Con/a.md', to, write, skipped)).toEqual(['c.md'])
    expect(skipped).toEqual(['b.md'])
    expect(readFileSync(join(root, 'c.md'), 'utf8')).toBe('[a](a.md)\n')
  })
  it('moving a file keeps database "files" cells and relation targets that name it', async () => {
    const root = workspace()
    mkdirSync(join(root, 'docs'))
    writeFileSync(join(root, 'docs/hop-dong.pdf'), 'pdf')
    writeFileSync(join(root, 'Sổ/schema.json'), JSON.stringify({ name: 'Sổ', columns: [{ id: 'title', type: 'text' }, { id: 'tep', type: 'files' }, { id: 'lk', type: 'relation', relation: { database: 'Dự án/Việc' } }] }))
    writeFileSync(join(root, 'Sổ/r1.md'), '---\ntitle: Một\ntep:\n  - docs/hop-dong.pdf\n  - https://x.vn/a.pdf\n---\nthân\n')
    writeFileSync(join(root, 'Sổ/r2.md'), '---\ntitle: Hai\n---\n')
    mkdirSync(join(root, 'archive'))
    const to = await moveEntry(root, 'docs/hop-dong.pdf', 'archive')
    expect(await relinkProps(root, 'docs/hop-dong.pdf', to)).toEqual(['Sổ/r1.md'])
    const row = matter(readFileSync(join(root, 'Sổ/r1.md'), 'utf8'))
    expect(row.data['tep']).toEqual(['archive/hop-dong.pdf', 'https://x.vn/a.pdf'])
    expect(row.content).toBe('thân\n')
    expect(readFileSync(join(root, 'Sổ/r2.md'), 'utf8')).toBe('---\ntitle: Hai\n---\n') // untouched
    expect(await relinkProps(root, 'Dự án', 'Kho/Dự án')).toEqual(['Sổ/schema.json'])
    expect(JSON.parse(readFileSync(join(root, 'Sổ/schema.json'), 'utf8')).columns[2].relation.database).toBe('Kho/Dự án/Việc')
  })
  it('rewrites each item of a comma-separated "files" cell', async () => {
    const root = workspace()
    writeFileSync(join(root, 'Sổ/schema.json'), JSON.stringify({ name: 'Sổ', columns: [{ id: 'title', type: 'text' }, { id: 'f', type: 'files' }] }))
    writeFileSync(join(root, 'Sổ/r1.md'), '---\ntitle: Một\nf: assets/a.png, assets/b.png, khac/c.png\n---\n')
    writeFileSync(join(root, 'Sổ/r2.md'), '---\ntitle: Hai\nf: khac/c.png, khac/d.png\n---\n')
    expect(await relinkProps(root, 'assets', 'media')).toEqual(['Sổ/r1.md'])
    expect(matter(readFileSync(join(root, 'Sổ/r1.md'), 'utf8'), {}).data['f']).toEqual(['media/a.png', 'media/b.png', 'khac/c.png'])
    expect(readFileSync(join(root, 'Sổ/r2.md'), 'utf8')).toBe('---\ntitle: Hai\nf: khac/c.png, khac/d.png\n---\n')
  })
  it('keeps a file\'s extension unless the new name ends in one that looks like an extension', async () => {
    const root = workspace()
    mkdirSync(join(root, 'Đổi'))
    for (const f of ['a.txt', 'b.txt', 'c.tar.gz', 'd.pdf', 'e.7z', 'f.properties', 'g.zip']) writeFileSync(join(root, 'Đổi', f), 'x')
    expect(await renameEntry(root, 'Đổi/a.txt', 'bản v1.2')).toBe('Đổi/bản v1.2.txt') // ".2" is no extension
    expect(await renameEntry(root, 'Đổi/b.txt', 'mới.csv')).toBe('Đổi/mới.csv')
    expect(await renameEntry(root, 'Đổi/c.tar.gz', 'gói')).toBe('Đổi/gói.tar.gz')
    expect(await renameEntry(root, 'Đổi/d.pdf', 'Báo cáo Q1. Bản cuối')).toBe('Đổi/Báo cáo Q1. Bản cuối.pdf')
    expect(await renameEntry(root, 'Đổi/e.7z', 'sao lưu')).toBe('Đổi/sao lưu.7z')
    expect(await renameEntry(root, 'Đổi/f.properties', 'app2')).toBe('Đổi/app2.properties')
    expect(await renameEntry(root, 'Đổi/g.zip', 'h.7z')).toBe('Đổi/h.7z')
  })

  it.skipIf(process.getuid?.() === 0)('shows a folder that cannot be read as empty, never fails the whole tree', async () => {
    const root = workspace()
    mkdirSync(join(root, 'Khoá'))
    chmodSync(join(root, 'Khoá'), 0o000)
    try {
      const tree = await listTree(root, '', undefined, ['Khoá'])
      expect(tree.find((e) => e.name === 'Khoá')).toMatchObject({ children: [] })
    } finally { chmodSync(join(root, 'Khoá'), 0o755) }
  })

  it('never puts a page, or a folder holding pages or a database, into an "assets" folder', async () => {
    const root = workspace()
    mkdirSync(join(root, 'assets/ảnh'), { recursive: true })
    mkdirSync(join(root, 'Kho/Việc'), { recursive: true })
    writeFileSync(join(root, 'Kho/Việc/schema.json'), '{"name":"Việc","columns":[]}')
    await expect(moveEntry(root, 'index.md', 'assets')).rejects.toThrow(/assets/)
    await expect(moveEntry(root, 'Dự án', 'assets/ảnh')).rejects.toThrow(/assets/) // holds Con/a.md
    await expect(moveEntry(root, 'Kho', 'assets')).rejects.toThrow(/assets/) // holds a database
    await expect(renameEntry(root, 'Kho', 'assets')).rejects.toThrow(/assets/)
    await expect(renameEntry(root, 'Dự án/ghi chú.txt', 'ghi chú.md')).resolves.toBe('Dự án/ghi chú.md') // outside assets: fine
    await expect(createPage(root, 'assets/Mới.md')).rejects.toThrow(/assets/)
    expect(existsSync(join(root, 'index.md')) && existsSync(join(root, 'Kho/Việc/schema.json'))).toBe(true)
    // attachments and other files still go there
    expect(await moveEntry(root, 'Dự án/ảnh.png', 'assets')).toBe('assets/ảnh.png')
    expect(await moveEntry(root, 'Dự án/Con/a.md', '')).toBe('a.md')
    expect(await renameEntry(root, 'Dự án', 'tệp')).toBe('tệp')
    mkdirSync(join(root, 'tệp2'))
    expect(await renameEntry(root, 'tệp2', 'assets2')).toBe('assets2')
  })
  it('lists a link to a file inside the workspace as that file, but no link to a folder or out of it', async () => {
    const root = workspace()
    const outside = mkdtempSync(join(tmpdir(), 'out-'))
    writeFileSync(join(outside, 'x.md'), '# x\n')
    symlinkSync(join(root, 'Dự án/Con/a.md'), join(root, 'lối tắt.md'))
    symlinkSync(join(outside, 'x.md'), join(root, 'ngoài.md'))
    symlinkSync(join(root, 'Dự án'), join(root, 'vòng'))
    expect((await listTree(root)).map((n) => n.name)).toEqual(['Dự án', 'index', 'lối tắt'])
  })
  it('reads only the folders the user opened when told which', async () => {
    const root = workspace()
    const t = await listTree(root, '', undefined, [])
    expect(t.find((n) => n.name === 'Dự án')).toEqual({ name: 'Dự án', path: 'Dự án', isDir: true })
    const t2 = await listTree(root, '', undefined, ['Dự án'])
    const d = t2.find((n) => n.name === 'Dự án')!
    expect(d.children!.map((n) => n.name)).toEqual(['Con', 'ảnh.png', 'ghi chú.txt'])
    expect(d.children!.find((n) => n.name === 'Con')!.children).toBeUndefined()
  })
  it('asks OneDrive about the folders it reads only, one folder at a time', async () => {
    const root = workspace()
    mkdirSync(join(root, 'Ảnh'))
    writeFileSync(join(root, 'Ảnh/a.jpg'), 'x')
    writeFileSync(join(root, 'b.png'), 'x')
    const calls: { dir: string; recursive: boolean }[] = []
    setCloudDeps({ platform: 'win32', stat: async () => ({ size: 10, blocks: 0 }), syncRoots: async () => [root], listPlaceholders: async (dir, recursive) => { calls.push({ dir, recursive }); return [join(root, 'b.png')] } })
    try {
      const t = await listTree(root, '', undefined, [])
      expect(t.find((n) => n.name === 'b.png')!.cloudOnly).toBe(true)
      expect(calls).toEqual([{ dir: join(root, ''), recursive: false }])
    } finally { setCloudDeps(null) }
  })
  it('a database row rewritten by a move keeps the created time its file gave it', async () => {
    const root = workspace()
    writeFileSync(join(root, 'Sổ/schema.json'), JSON.stringify({ name: 'Sổ', columns: [{ id: 'title', type: 'text' }, { id: 'tao', type: 'created_time' }] }))
    writeFileSync(join(root, 'Sổ/r1.md'), '---\ntitle: Một\n---\n![](../assets/a.png)\n')
    const born = statSync(join(root, 'Sổ/r1.md'))
    const out = await keepRowCreatedTime(join(root, 'Sổ/r1.md'), '---\ntitle: Một\n---\n![](../media/a.png)\n')
    const data = matter(out, {}).data
    expect(data['tao']).toBe(new Date(born.birthtimeMs || born.mtimeMs).toISOString())
    expect(matter(out, {}).content).toBe('![](../media/a.png)\n')
    expect(await keepRowCreatedTime(join(root, 'index.md'), 'x\n')).toBe('x\n') // not a row: as it is
  })
  it('renaming a file without typing an extension keeps the one it had', async () => {
    const root = workspace()
    expect(await renameEntry(root, 'Dự án/ảnh.png', 'ảnh mới')).toBe('Dự án/ảnh mới.png')
    expect(await renameEntry(root, 'Dự án/ghi chú.txt', 'ghi chú.csv')).toBe('Dự án/ghi chú.csv')
  })
  it('never touches hidden files or folders', async () => {
    const root = workspace()
    writeFileSync(join(root, '.workspace/config.json'), '{}')
    await expect(readText(root, '.workspace/config.json')).rejects.toThrow(/ẩn/)
    await expect(writeText(root, '.workspace/config.json', 'x')).rejects.toThrow(/ẩn/)
    await expect(createFile(root, '.git/x.txt')).rejects.toThrow(/ẩn/)
    await expect(moveEntry(root, '.workspace', 'Dự án')).rejects.toThrow(/ẩn/)
    await expect(moveEntry(root, 'index.md', '.workspace')).rejects.toThrow()
    symlinkSync(join(root, '.workspace/config.json'), join(root, 'cfg.txt'))
    await expect(readText(root, 'cfg.txt')).rejects.toThrow(/ẩn/)
    expect(readFileSync(join(root, '.workspace/config.json'), 'utf8')).toBe('{}')
    expect((await readText(root, './Dự án/ghi chú.txt'))!.text).toBe('xin chào') // ./ written by hand is no hidden folder
  })
  it('a .md that already sits in "assets" can be renamed; an attached README.MD can move there', async () => {
    const root = workspace()
    mkdirSync(join(root, 'assets'))
    writeFileSync(join(root, 'assets/ghi.md'), 'x')
    writeFileSync(join(root, 'README.MD'), 'x')
    expect(await renameEntry(root, 'assets/ghi.md', 'ghi 2')).toBe('assets/ghi 2.md')
    expect(await moveEntry(root, 'README.MD', 'assets')).toBe('assets/README.MD')
    writeFileSync(join(root, 'assets/x.txt'), 'x')
    await expect(renameEntry(root, 'assets/x.txt', 'x.md')).rejects.toThrow(/assets/)
  })
  it('never moves a file reached through a link out of the workspace', async () => {
    const root = workspace()
    const outside = mkdtempSync(join(tmpdir(), 'out-'))
    writeFileSync(join(outside, 'bí mật.txt'), 'x')
    symlinkSync(outside, join(root, 'ra-ngoài'))
    await expect(moveEntry(root, 'ra-ngoài/bí mật.txt', '')).rejects.toThrow(/ngoài workspace/)
    expect(existsSync(join(outside, 'bí mật.txt'))).toBe(true)
  })
  it('rewrites every row that names a moved file, even rows with identical text', async () => {
    const root = workspace()
    writeFileSync(join(root, 'Sổ/schema.json'), JSON.stringify({ name: 'Sổ', columns: [{ id: 'title', type: 'text' }, { id: 'tep', type: 'files' }] }))
    const same = '---\ntitle: Mẫu\ntep:\n  - docs/a.pdf\n---\n'
    writeFileSync(join(root, 'Sổ/r1.md'), same)
    writeFileSync(join(root, 'Sổ/r2.md'), same)
    expect((await relinkProps(root, 'docs/a.pdf', 'archive/a.pdf')).sort()).toEqual(['Sổ/r1.md', 'Sổ/r2.md'])
    expect(matter(same, {}).data['tep']).toEqual(['docs/a.pdf']) // nothing leaked into the parse of the old text
  })
  it('does not read (download) cloud-only rows when fixing database paths', async () => {
    const root = workspace()
    writeFileSync(join(root, 'Sổ/schema.json'), JSON.stringify({ name: 'Sổ', columns: [{ id: 'tep', type: 'files' }] }))
    writeFileSync(join(root, 'Sổ/r1.md'), '---\ntep: docs/a.pdf\n---\n')
    const cloudRow = join(root, 'Sổ/r1.md')
    setCloudDeps({ platform: 'win32', stat: async () => ({ size: 10, blocks: 0 }), syncRoots: async () => [root], listPlaceholders: async () => [cloudRow] })
    try {
      const skipped: string[] = []
      expect(await relinkProps(root, 'docs/a.pdf', 'archive/a.pdf', undefined, skipped)).toEqual([])
      expect(skipped).toEqual(['Sổ/r1.md'])
    } finally { setCloudDeps(null) }
  })
  it('never moves into a folder that is a link out of the workspace', async () => {
    const root = workspace()
    const outside = mkdtempSync(join(tmpdir(), 'out-'))
    symlinkSync(outside, join(root, 'ra-ngoài'))
    await expect(moveEntry(root, 'index.md', 'ra-ngoài')).rejects.toThrow(/ngoài workspace/)
    expect(existsSync(join(root, 'index.md'))).toBe(true)
  })
  it('only shows a file that cannot be written', async () => {
    const root = workspace()
    chmodSync(join(root, 'Dự án/ghi chú.txt'), 0o444)
    const f = await readText(root, 'Dự án/ghi chú.txt')
    if (process.getuid?.() === 0) return // root may write anything: nothing to check here
    expect(f?.readOnly).toMatch(/chỉ đọc/)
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
  it('trashes and restores a .json file without taking it for a sidecar', async () => {
    const root = workspace()
    writeFileSync(join(root, 'Dự án/data.json'), '{"a":1}')
    await moveToTrash(root, 'index.md')
    await moveToTrash(root, 'Dự án/data.json')
    const list = await listTrash(root)
    expect(list.map((e) => e.original).sort()).toEqual(['Dự án/data.json', 'index.md'])
    expect(await purgeExpired(root)).toBe(0) // reading the trash no longer throws
    const e = list.find((x) => x.original === 'Dự án/data.json')!
    expect(await restore(root, e.id)).toBe('Dự án/data.json')
    expect(readFileSync(join(root, 'Dự án/data.json'), 'utf8')).toBe('{"a":1}')
    await purge(root, list.find((x) => x.original === 'index.md')!.id)
    expect(await listTrash(root)).toEqual([])
  })
  it('renames a file that is not a page to exactly the name typed', async () => {
    const root = workspace()
    expect(await renameEntry(root, 'Dự án/ghi chú.txt', 'ghi chú.md')).toBe('Dự án/ghi chú.md') // becomes a page
    writeFileSync(join(root, 'README.MD'), 'x')
    expect(await renameEntry(root, 'README.MD', 'README2.MD')).toBe('README2.MD')
    expect(await renameEntry(root, 'Dự án/ảnh.png', 'logo.png')).toBe('Dự án/logo.png')
    expect(await renameEntry(root, 'index.md', 'Trang chủ')).toBe('Trang chủ.md') // a page keeps .md
  })
  it('hands only documents, media and plain text to the system app', () => {
    const refused = ['a.exe', 'b.BAT', 'c.ps1', 'd.lnk', 'e.html', 'e2.doc', 'e3.xls', 'e4.ppt', 'e5.rtf', 'f.msc', 'g.chm', 'h.iso', 'i.vhdx', 'j.settingcontent-ms', 'k.msix',
      'l.appinstaller', 'm.xll', 'n.docm', 'o.xlsm', 'p.pptm', 'q.xlam', 'r.wsc', 's.sct', 't.rdp', 'u.jnlp', 'v.diagcab', 'w.mdb', 'README', 'x.js']
    for (const f of refused) expect(OPENABLE.test(f), f).toBe(false)
    for (const f of ['a.pdf', 'b.PNG', 'c.docx', 'd.mp4', 'e.txt', 'f.xlsx', 'g.zip', 'h.mov']) expect(OPENABLE.test(f), f).toBe(true)
  })
})
