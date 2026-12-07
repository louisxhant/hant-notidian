import { describe, it, expect, beforeEach } from 'vitest'
import { mkdtempSync, readFileSync, readdirSync, existsSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { writePage } from './workspace'
import { listConflicts, resolveConflict, parseConflictName } from './conflicts'

let root: string
beforeEach(() => { root = mkdtempSync(join(tmpdir(), 'cf-')) })
const read = (rel: string) => readFileSync(join(root, rel), 'utf8')
const archived = () => readdirSync(join(root, '.workspace', 'conflicts'))

describe('parseConflictName', () => {
  it('recognises OneDrive machine suffixes', () => {
    expect(parseConflictName('Trang-DESKTOP-AB12CD.md')).toEqual({ base: 'Trang.md', machine: 'DESKTOP-AB12CD' })
  })
  it('ignores normal names', () => {
    expect(parseConflictName('Kế-hoạch.md')).toBeNull()
    expect(parseConflictName('note.md')).toBeNull()
  })
})

describe('listConflicts', () => {
  it('needs the original to exist', async () => {
    await writePage(root, 'A-PC1.md', {}, 'x')
    expect(await listConflicts(root)).toEqual([])
    await writePage(root, 'A.md', {}, 'y')
    expect(await listConflicts(root)).toEqual([{ original: 'A.md', copy: 'A-PC1.md', machine: 'PC1' }])
  })
  it('finds copies in subfolders and skips .workspace', async () => {
    await writePage(root, 'd/B.md', {}, '1')
    await writePage(root, 'd/B-LAPTOP.md', {}, '2')
    await writePage(root, '.workspace/conflicts/C.md', {}, '3')
    await writePage(root, '.workspace/conflicts/C-PC.md', {}, '4')
    const r = await listConflicts(root)
    expect(r.map((c) => c.copy)).toEqual(['d/B-LAPTOP.md'])
  })
})

describe('resolveConflict', () => {
  const c = { original: 'A.md', copy: 'A-PC1.md', machine: 'PC1' }
  beforeEach(async () => {
    await writePage(root, 'A.md', {}, 'orig')
    await writePage(root, 'A-PC1.md', {}, 'copy')
  })
  it('keep-original archives the copy', async () => {
    await resolveConflict(root, c, 'keep-original')
    expect(read('A.md')).toBe('orig')
    expect(existsSync(join(root, 'A-PC1.md'))).toBe(false)
    expect(archived()).toHaveLength(1)
  })
  it('keep-copy replaces the original and archives it', async () => {
    await resolveConflict(root, c, 'keep-copy')
    expect(read('A.md')).toBe('copy')
    expect(archived()).toHaveLength(1)
  })
  it('merged writes text and archives both', async () => {
    await resolveConflict(root, c, 'merged', 'gộp')
    expect(read('A.md')).toBe('gộp')
    expect(archived()).toHaveLength(2)
    expect(await listConflicts(root)).toEqual([])
  })
  it('merged without text fails and changes nothing', async () => {
    await expect(resolveConflict(root, c, 'merged')).rejects.toThrow()
    expect(read('A.md')).toBe('orig')
  })
})
