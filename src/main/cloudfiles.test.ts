import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, promises as fsp } from 'fs'
import { tmpdir } from 'os'
import { join, resolve } from 'path'
import { cloudScan, isPlaceholderAttr, setCloudDeps, type CloudDeps } from './cloudfiles'
import { createDatabase, readDatabase, updateSchema } from './databases'
import { SearchIndex } from './search'
import { rewriteLinks } from './pageOps'
import { listPages, readPage } from './workspace'
import { backlinks } from './attachments'
import { validateRows } from './dbtools'

describe('isPlaceholderAttr', () => {
  it('knows the three placeholder attributes', () => {
    expect(isPlaceholderAttr(0x400000)).toBe(true) // RECALL_ON_DATA_ACCESS
    expect(isPlaceholderAttr(0x40000)).toBe(true) // RECALL_ON_OPEN
    expect(isPlaceholderAttr(0x1000)).toBe(true) // OFFLINE
    expect(isPlaceholderAttr(5248544)).toBe(true) // a real OneDrive cloud-only file
    expect(isPlaceholderAttr(0x20)).toBe(false) // archive
    expect(isPlaceholderAttr(1057)).toBe(false) // a downloaded OneDrive file (archive, reparse point)
  })
})

/** Fake detection: `cloud` holds the absolute paths that are placeholders; calls are counted. */
function fake(cloud: string[], over: Partial<CloudDeps> = {}) {
  const calls: { dir: string; recursive: boolean }[] = []
  const deps: CloudDeps = {
    platform: 'win32',
    stat: async () => ({ size: 100, blocks: 0 }),
    syncRoots: async () => [tmpdir()],
    listPlaceholders: async (dir, recursive) => { calls.push({ dir, recursive }); return cloud },
    ...over
  }
  return { deps, calls }
}

describe('cloudScan', () => {
  const dir = resolve(tmpdir(), 'cloud-x')
  const a = join(dir, 'a.md')
  const b = join(dir, 'b.md')
  afterEach(() => setCloudDeps(null))

  it('is a no-op away from Windows', async () => {
    const { deps, calls } = fake([a], { platform: 'linux' })
    setCloudDeps(deps)
    expect(await cloudScan(dir).isCloudOnly(a)).toBe(false)
    expect(calls).toEqual([])
  })

  it('asks Windows once per scan, not per file', async () => {
    const { deps, calls } = fake([a.toUpperCase()]) // Windows paths are case-insensitive
    setCloudDeps(deps)
    const scan = cloudScan(dir)
    expect(await scan.isCloudOnly(a)).toBe(true)
    expect(await scan.isCloudOnly(b)).toBe(false)
    expect(await scan.isCloudOnly(join(dir, 'sub', 'c.md'))).toBe(false)
    expect(calls).toEqual([{ dir, recursive: true }])
  })

  it('a non-recursive scan lists another folder on its own', async () => {
    const { deps, calls } = fake([])
    setCloudDeps(deps)
    const scan = cloudScan(dir, false)
    await scan.isCloudOnly(a)
    await scan.isCloudOnly(join(dir, 'sub', 'c.md'))
    await scan.isCloudOnly(join(dir, 'sub', 'd.md'))
    expect(calls).toEqual([{ dir, recursive: false }, { dir: join(dir, 'sub'), recursive: false }])
  })

  it('skips the listing when stat already settles it', async () => {
    for (const st of [{ size: 0, blocks: 0 }, { size: 900, blocks: 8 }]) {
      const { deps, calls } = fake([a], { stat: async () => st })
      setCloudDeps(deps)
      expect(await cloudScan(dir).isCloudOnly(a)).toBe(false)
      expect(calls).toEqual([])
    }
  })

  it('only looks inside cloud sync folders', async () => {
    const { deps, calls } = fake([a], { syncRoots: async () => [resolve(tmpdir(), 'elsewhere')] })
    setCloudDeps(deps)
    expect(await cloudScan(dir).isCloudOnly(a)).toBe(false)
    expect(calls).toEqual([])
  })

  it('a failed listing reads the file as usual', async () => {
    const { deps } = fake([], { listPlaceholders: async () => { throw new Error('no powershell') } })
    setCloudDeps(deps)
    expect(await cloudScan(dir).isCloudOnly(a)).toBe(false)
  })
})

describe('scans leave cloud-only files unread', () => {
  let root: string
  let reads: string[]
  const cloudFiles: string[] = []
  const makeCloud = (rel: string) => cloudFiles.push(resolve(root, rel))
  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'cloud-'))
    cloudFiles.length = 0
    setCloudDeps(fake(cloudFiles, { syncRoots: async () => [root] }).deps)
    reads = []
    const real = fsp.readFile.bind(fsp)
    vi.spyOn(fsp, 'readFile').mockImplementation(((p: Parameters<typeof fsp.readFile>[0], ...rest: unknown[]) => {
      reads.push(resolve(String(p)))
      return (real as (...a: unknown[]) => Promise<unknown>)(p, ...rest)
    }) as typeof fsp.readFile)
  })
  afterEach(() => { vi.restoreAllMocks(); setCloudDeps(null) })
  const wasRead = (rel: string) => reads.includes(resolve(root, rel))

  it('database: a cloud-only row shows its file name, no values, and is not read', async () => {
    const rel = await createDatabase(root, { name: 'Việc', columns: [{ id: 'title', name: 'Tên', type: 'text' }, { id: 'n', name: 'Số', type: 'number' }, { id: 'f', name: 'F', type: 'formula', formula: 'prop("Số") + 1' }, { id: 'at', name: 'Sửa', type: 'last_edited_time' }] })
    writeFileSync(join(root, rel, 'local.md'), '---\ntitle: Có\nn: 2\n---\n')
    writeFileSync(join(root, rel, 'Họp tuần.md'), '---\ntitle: BÍ MẬT\nn: 5\n---\n')
    makeCloud(`${rel}/Họp tuần.md`)
    const db = await readDatabase(root, rel)
    expect(wasRead(`${rel}/Họp tuần.md`)).toBe(false)
    const cloud = db.rows.find((r) => r.id === 'Họp tuần')!
    expect(cloud.cloudOnly).toBe(true)
    expect(cloud.values['title']).toBeUndefined()
    expect(cloud.values['f']).toBeUndefined() // no formula over values never read
    expect(typeof cloud.values['at']).toBe('string') // times come from stat, which downloads nothing
    expect(db.rows.find((r) => r.id === 'local')!.values['f']).toBe(3)
    expect(validateRows(db).some((i) => i.row === 'Họp tuần')).toBe(false)
    // numbering a new id column leaves the cloud-only row alone
    await updateSchema(root, rel, [...db.schema.columns.filter((c) => c.type !== 'formula'), { id: 'no', name: 'Mã', type: 'id' }])
    expect(wasRead(`${rel}/Họp tuần.md`)).toBe(false)
    expect(readFileSync(join(root, rel, 'Họp tuần.md'), 'utf8')).not.toContain('no:')
  })

  it('database: opening the row reads that file only', async () => {
    const rel = await createDatabase(root, { name: 'D', columns: [{ id: 'title', name: 'Tên', type: 'text' }] })
    writeFileSync(join(root, rel, 'a.md'), '---\ntitle: A\n---\nthân A\n')
    writeFileSync(join(root, rel, 'b.md'), '---\ntitle: B\n---\n')
    makeCloud(`${rel}/a.md`)
    makeCloud(`${rel}/b.md`)
    expect((await readPage(root, `${rel}/a.md`)).body).toContain('thân A')
    expect(wasRead(`${rel}/a.md`)).toBe(true)
    expect(wasRead(`${rel}/b.md`)).toBe(false)
  })

  it('sidebar: a cloud-only page keeps its file name and is marked', async () => {
    mkdirSync(join(root, 'Ghi chú'))
    writeFileSync(join(root, 'Ghi chú', 'page-abc.md'), '---\ntitle: Tiêu đề thật\nicon: 🚀\n---\n')
    writeFileSync(join(root, 'Local.md'), '---\nicon: ⭐\n---\n')
    makeCloud('Ghi chú/page-abc.md')
    const tree = await listPages(root)
    const folder = tree.find((n) => n.isDir)!
    expect(folder.children).toEqual([{ name: 'page-abc', path: 'Ghi chú/page-abc.md', isDir: false, cloudOnly: true }])
    expect(tree.find((n) => n.path === 'Local.md')!.icon).toBe('⭐')
    expect(wasRead('Ghi chú/page-abc.md')).toBe(false)
  })

  it('search: a cloud-only page is found by name, its text is not read until it is downloaded', async () => {
    writeFileSync(join(root, 'Kế hoạch.md'), '# Kế hoạch\nnội dung bí mật\n')
    writeFileSync(join(root, 'Khác.md'), '# Khác\nbí mật cục bộ\n')
    makeCloud('Kế hoạch.md')
    const idx = new SearchIndex(':memory:')
    try {
      await idx.reindex(root)
      expect(wasRead('Kế hoạch.md')).toBe(false)
      expect(idx.search('ke hoach').map((h) => h.path)).toEqual(['Kế hoạch.md'])
      expect(idx.search('mat').map((h) => h.path)).toEqual(['Khác.md'])
      expect((await idx.reindex(root)).indexed).toBe(0) // still cloud-only: nothing to redo
      cloudFiles.length = 0 // the user opened it: downloaded, same mtime
      await idx.reindex(root)
      expect(idx.search('mat').map((h) => h.path).sort()).toEqual(['Khác.md', 'Kế hoạch.md'])
    } finally { idx.close() }
  })

  it('rename: links in cloud-only files are left as they are and reported', async () => {
    writeFileSync(join(root, 'New.md'), 'x\n')
    writeFileSync(join(root, 'Home.md'), 'See [[Old]]\n')
    writeFileSync(join(root, 'Far.md'), 'See [[Old]]\n')
    makeCloud('Far.md')
    const skipped: string[] = []
    const changed = await rewriteLinks(root, 'Old.md', 'New.md', undefined, skipped)
    expect(changed).toEqual(['Home.md'])
    expect(skipped).toEqual(['Far.md'])
    expect(wasRead('Far.md')).toBe(false)
    expect(readFileSync(join(root, 'Far.md'), 'utf8')).toBe('See [[Old]]\n')
  })

  it('backlinks: cloud-only pages are not opened to look for links', async () => {
    writeFileSync(join(root, 'T.md'), 'x\n')
    writeFileSync(join(root, 'A.md'), '[[T]]\n')
    writeFileSync(join(root, 'B.md'), '[[T]]\n')
    makeCloud('B.md')
    expect((await backlinks(root, 'T.md')).map((b) => b.path)).toEqual(['A.md'])
    expect(wasRead('B.md')).toBe(false)
  })
})
