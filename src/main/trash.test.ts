import { describe, it, expect, beforeEach } from 'vitest'
import { mkdtempSync, existsSync, readFileSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { writePage } from './workspace'
import { moveToTrash, listTrash, restore, purge } from './trash'

let root: string
beforeEach(async () => {
  root = mkdtempSync(join(tmpdir(), 'tr-'))
  await writePage(root, 'd/A.md', {}, 'a')
})

describe('trash', () => {
  it('moves out of the tree and lists with origin', async () => {
    await moveToTrash(root, 'd/A.md')
    expect(existsSync(join(root, 'd', 'A.md'))).toBe(false)
    const l = await listTrash(root)
    expect(l).toHaveLength(1)
    expect(l[0].original).toBe('d/A.md')
  })
  it('restores to the original place', async () => {
    await moveToTrash(root, 'd/A.md')
    const [e] = await listTrash(root)
    expect(await restore(root, e.id)).toBe('d/A.md')
    expect(readFileSync(join(root, 'd', 'A.md'), 'utf8')).toBe('a')
    expect(await listTrash(root)).toEqual([])
  })
  it('never overwrites when the name was reused', async () => {
    await moveToTrash(root, 'd/A.md')
    await writePage(root, 'd/A.md', {}, 'new')
    const [e] = await listTrash(root)
    expect(await restore(root, e.id)).toBe('d/A(khôi phục).md')
    expect(readFileSync(join(root, 'd', 'A.md'), 'utf8')).toBe('new')
  })
  it('purge removes for good, and ids cannot escape', async () => {
    await moveToTrash(root, 'd/A.md')
    const [e] = await listTrash(root)
    await purge(root, e.id)
    expect(await listTrash(root)).toEqual([])
    await expect(restore(root, '../x')).rejects.toThrow()
    await expect(purge(root, 'a/b')).rejects.toThrow()
  })
  it('empty trash lists nothing', async () => {
    expect(await listTrash(root)).toEqual([])
  })
})
