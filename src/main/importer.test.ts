import { describe, it, expect, beforeEach } from 'vitest'
import { mkdtempSync, writeFileSync, mkdirSync, readFileSync, existsSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { makeZip } from './zip'
import { importNotionZip, importObsidianVault, stripNotionId, rewriteLinks, convertObsidian, flattenZips } from './importer'
import { listDatabases } from './databases'

let root: string
let tmp: string
const ID1 = 'a'.repeat(32)
const ID2 = 'b'.repeat(32)
const ID3 = 'c'.repeat(32)
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'imp-'))
  tmp = mkdtempSync(join(tmpdir(), 'src-'))
})

describe('notion', () => {
  it('strips ids from files and folders only', () => {
    expect(stripNotionId(`Trang ${ID1}.md`)).toBe('Trang.md')
    expect(stripNotionId(`Thư mục ${ID1}`)).toBe('Thư mục')
    expect(stripNotionId('Không có id.md')).toBe('Không có id.md')
  })
  it('rewrites links to the renamed target', () => {
    const map = new Map([[`Cha ${ID1}/Con ${ID2}.md`, 'Cha/Con.md'], [`Cha ${ID1}.md`, 'Cha.md']])
    const r = rewriteLinks(`xem [Con](Cha%20${ID1}/Con%20${ID2}.md) và [web](https://x.y)`, `Cha ${ID1}.md`, 'Cha.md', map)
    expect(r.text).toContain('[Con](Cha/Con.md)')
    expect(r.text).toContain('[web](https://x.y)')
    expect(r.n).toBe(1)
  })
  it('imports a zip incl. nested part, images and csv tables', async () => {
    const png = Buffer.from([137, 80, 78, 71])
    const inner = makeZip([
      { name: `Cha ${ID1}.md`, data: Buffer.from(`# Cha\n\n[Con](Cha%20${ID1}/Con%20${ID2}.md)\n\n![a](Cha%20${ID1}/p.png)\n`) },
      { name: `Cha ${ID1}/Con ${ID2}.md`, data: Buffer.from('# Con\n') },
      { name: `Cha ${ID1}/p.png`, data: png },
      { name: `Việc ${ID3}.csv`, data: Buffer.from('Tên,Hạn\nA,2026-01-02\n') }
    ])
    const zipFile = join(tmp, 'Export-1.zip')
    writeFileSync(zipFile, makeZip([{ name: 'Export-1-Part-1.zip', data: inner }]))
    const seen: number[] = []
    const r = await importNotionZip(root, zipFile, (d) => seen.push(d))
    expect(r).toMatchObject({ pages: 2, assets: 1, databases: 1, rewritten: 2 })
    expect(seen.length).toBeGreaterThan(0)
    const cha = readFileSync(join(root, r.folder, 'Cha.md'), 'utf8')
    expect(cha).toContain('[Con](Cha/Con.md)')
    expect(cha).toContain('![a](Cha/p.png)')
    expect(existsSync(join(root, r.folder, 'Cha', 'Con.md'))).toBe(true)
    expect(await listDatabases(root)).toHaveLength(1)
  })
  it('refuses entries that climb out of the folder and never overwrites', async () => {
    const zipFile = join(tmp, 'Bad.zip')
    writeFileSync(zipFile, makeZip([{ name: '../evil.md', data: Buffer.from('x') }, { name: 'ok.md', data: Buffer.from('y') }]))
    const a = await importNotionZip(root, zipFile)
    expect(existsSync(join(root, 'evil.md'))).toBe(false)
    expect(a.warnings.length).toBeGreaterThan(0)
    const b = await importNotionZip(root, zipFile)
    expect(b.folder).not.toBe(a.folder)
  })
  it('flattenZips leaves non-zip names alone', () => {
    expect(flattenZips([{ name: 'a.md', data: Buffer.from('x') }])).toHaveLength(1)
  })
})

describe('obsidian', () => {
  it('converts embeds and skips .obsidian', () => {
    const by = new Map([['p.png', 'img/p.png']])
    expect(convertObsidian('![[p.png]] ![[Ghi chú]] [[Giữ]]', 'a/b.md', by).text).toBe('![](../img/p.png) [[Ghi chú]] [[Giữ]]')
    expect(convertObsidian('![[p.png|300]] ![[p.png|300x200]] ![[p.png|chú thích]] ![[p.png|0]]', 'a/b.md', by).text).toBe('![|300](../img/p.png) ![|300](../img/p.png) ![chú thích](../img/p.png) ![](../img/p.png)')
  })
  it('imports a vault into a new folder', async () => {
    mkdirSync(join(tmp, '.obsidian'))
    writeFileSync(join(tmp, '.obsidian', 'app.json'), '{}')
    mkdirSync(join(tmp, 'img'))
    writeFileSync(join(tmp, 'img', 'p.png'), Buffer.from([1]))
    writeFileSync(join(tmp, 'N.md'), '---\ntags: [x]\n---\n![[p.png]] và [[M]]\n')
    writeFileSync(join(tmp, 'M.md'), 'm')
    const r = await importObsidianVault(root, tmp)
    expect(r).toMatchObject({ pages: 2, assets: 1 })
    const n = readFileSync(join(root, r.folder, 'N.md'), 'utf8')
    expect(n).toContain('![](img/p.png)')
    expect(n).toContain('[[M]]')
    expect(n.startsWith('---')).toBe(true)
    expect(existsSync(join(root, r.folder, '.obsidian'))).toBe(false)
  })
})
