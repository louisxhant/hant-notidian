import { describe, it, expect, beforeEach } from 'vitest'
import { mkdtempSync, writeFileSync, mkdirSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { writePage } from './workspace'
import { createDatabase } from './databases'
import { buildExport, stripWikiLinks, markdownToDocxBody, dropRepeatedTitle } from './exporter'
import { readZip } from './zip'

let root: string
beforeEach(async () => {
  root = mkdtempSync(join(tmpdir(), 'ex-'))
  await writePage(root, 'A.md', { title: 'Trang A' }, '# Tiêu đề\n\nXem [[B]] và **đậm**.\n\n![x](assets/p.png)\n')
  await writePage(root, 'Thư mục/B.md', {}, '- một\n- hai\n\n```js\nlet a = 1\n```\n')
  mkdirSync(join(root, 'assets'))
  writeFileSync(join(root, 'assets', 'p.png'), Buffer.from([137, 80, 78, 71]))
  await createDatabase(root, { name: 'Việc', columns: [{ id: 'name', name: 'Tên', type: 'text' }] } as never)
})

describe('dropRepeatedTitle', () => {
  it('drops a leading heading that repeats the title, and only that', () => {
    expect(dropRepeatedTitle('# Trang thử\n\nNội dung\n', 'Trang thử')).toBe('Nội dung\n')
    expect(dropRepeatedTitle('# Khác\n\nNội dung\n', 'Trang thử')).toBe('# Khác\n\nNội dung\n')
    expect(dropRepeatedTitle('Mở đầu\n# Trang thử\n', 'Trang thử')).toBe('Mở đầu\n# Trang thử\n')
    expect(dropRepeatedTitle('# Trang thử\r\n\r\nA', 'Trang thử')).toBe('A')
    expect(dropRepeatedTitle('    # Example\n    print(1)\n', 'Example')).toBe('    # Example\n    print(1)\n') // indented code, not a heading
    expect(dropRepeatedTitle('#\nExample\n', 'Example')).toBe('#\nExample\n')
    expect(dropRepeatedTitle('\n\n# Trang thử\nA', 'Trang thử')).toBe('A')
  })
  it('html shows the page title once', async () => {
    const r = mkdtempSync(join(tmpdir(), 'exp-title-'))
    await writePage(r, 'Một.md', {}, '# Một\n\nChữ\n')
    const html = (await buildExport(r, { kind: 'page', rel: 'Một.md' }, 'html')).data.toString('utf8')
    expect(html.match(/<h1>Một<\/h1>/g)).toHaveLength(1)
  })
})

describe('export', () => {
  it('turns wiki links into plain text', () => {
    expect(stripWikiLinks('a [[B]] [[C|nhãn]]')).toBe('a B nhãn')
  })
  it('html is self-contained: images inlined, wiki links flattened, one section per page', async () => {
    const r = await buildExport(root, { kind: 'workspace' }, 'html')
    const html = r.data.toString('utf8')
    expect(r.name.endsWith('.html')).toBe(true)
    expect(r.count).toBe(2)
    expect(html).toContain('<strong>đậm</strong>')
    expect(html).toContain('src="data:image/png;base64,')
    expect(html).not.toContain('[[')
    expect(html).toContain('Trang A')
  })
  it('a single page scope exports just that page', async () => {
    const r = await buildExport(root, { kind: 'page', rel: 'Thư mục/B.md' }, 'html')
    expect(r.count).toBe(1)
    expect(r.data.toString()).toContain('<li>một</li>')
  })
  it('markdown zip of a folder keeps the .md files and skips .workspace', async () => {
    await writePage(root, '.workspace/x.md', {}, 'hidden')
    const names = readZip((await buildExport(root, { kind: 'workspace' }, 'md-zip')).data).map((e) => e.name)
    expect(names).toContain('A.md')
    expect(names).toContain('Thư mục/B.md')
    expect(names).toContain('assets/p.png')
    expect(names.some((n) => n.startsWith('.workspace'))).toBe(false)
  })
  it('docx is a zip with a document part holding headings, lists and code', async () => {
    const r = await buildExport(root, { kind: 'workspace' }, 'docx')
    const doc = readZip(r.data).find((e) => e.name === 'word/document.xml')!.data.toString('utf8')
    expect(doc).toContain('Trang A')
    expect(doc).toContain('•')
    expect(doc).toContain('>một<')
    expect(doc).toContain('let a = 1')
    expect(markdownToDocxBody('# H\n\ntext')).toContain('w:sz')
  })
  it('an image width written as ![alt|300](src) is kept as the width, not shown in the alt text', async () => {
    await writePage(root, 'C.md', {}, '![ảnh nhỏ|300](assets/p.png)\n\n![Doanh thu | 2024](assets/p.png)\n\n![*đậm* x|200](assets/p.png)\n')
    const html = (await buildExport(root, { kind: 'page', rel: 'C.md' }, 'html')).data.toString('utf8')
    expect(html).toMatch(/<img src="data:image\/png;base64,[^"]+" alt="ảnh nhỏ" width="300">/)
    expect(html).toContain('alt="Doanh thu | 2024"')
    expect(html).toContain('alt="đậm x" width="200"')
    expect(markdownToDocxBody('![ảnh nhỏ|300](a.png)')).toContain('[ảnh: ảnh nhỏ]')
  })
  it('csv exports databases; page scope has none', async () => {
    const r = await buildExport(root, { kind: 'workspace' }, 'csv')
    expect(r.name.endsWith('.csv')).toBe(true)
    await expect(buildExport(root, { kind: 'page', rel: 'A.md' }, 'csv')).rejects.toThrow()
  })
})
