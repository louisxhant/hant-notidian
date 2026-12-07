import { describe, it, expect, beforeEach } from 'vitest'
import { mkdtempSync, readFileSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { writePage } from './workspace'
import { snapshotBefore, listVersions, readVersion, restoreVersion, KEEP, MIN_GAP_MS } from './history'

let root: string
const T0 = Date.UTC(2026, 11, 7, 9, 0, 0)
beforeEach(async () => {
  root = mkdtempSync(join(tmpdir(), 'hs-'))
  await writePage(root, 'd/P.md', {}, 'v1')
})
const page = () => readFileSync(join(root, 'd', 'P.md'), 'utf8')

describe('snapshotBefore', () => {
  it('keeps the old text and lists it newest first', async () => {
    expect(await snapshotBefore(root, 'd/P.md', T0)).toBe(true)
    await writePage(root, 'd/P.md', {}, 'v2')
    expect(await snapshotBefore(root, 'd/P.md', T0 + MIN_GAP_MS + 1)).toBe(true)
    const v = await listVersions(root, 'd/P.md')
    expect(v).toHaveLength(2)
    expect(v[0].at > v[1].at).toBe(true)
    expect(await readVersion(root, 'd/P.md', v[1].id)).toBe('v1')
    expect(await readVersion(root, 'd/P.md', v[0].id)).toBe('v2')
  })
  it('does not make a version per save inside the time gap', async () => {
    await snapshotBefore(root, 'd/P.md', T0)
    await writePage(root, 'd/P.md', {}, 'v2')
    expect(await snapshotBefore(root, 'd/P.md', T0 + 1000)).toBe(false)
    expect(await listVersions(root, 'd/P.md')).toHaveLength(1)
  })
  it('skips unchanged text and brand-new pages', async () => {
    await snapshotBefore(root, 'd/P.md', T0)
    expect(await snapshotBefore(root, 'd/P.md', T0 + MIN_GAP_MS * 2)).toBe(false)
    expect(await snapshotBefore(root, 'd/New.md', T0)).toBe(false)
  })
  it('keeps at most KEEP versions, dropping the oldest', async () => {
    for (let i = 0; i < KEEP + 5; i++) {
      await writePage(root, 'd/P.md', {}, `v${i}`)
      await snapshotBefore(root, 'd/P.md', T0 + i * (MIN_GAP_MS + 1))
    }
    const v = await listVersions(root, 'd/P.md')
    expect(v).toHaveLength(KEEP)
    expect(await readVersion(root, 'd/P.md', v.at(-1)!.id)).toBe('v5') // v0..v24 were saved (25), the 5 oldest are gone
  })
})

describe('restoreVersion', () => {
  it('restores and keeps what it replaced', async () => {
    await snapshotBefore(root, 'd/P.md', T0)
    await writePage(root, 'd/P.md', {}, 'v2 mới')
    const [old] = await listVersions(root, 'd/P.md')
    await restoreVersion(root, 'd/P.md', old.id, T0 + 5000)
    expect(page()).toBe('v1')
    const v = await listVersions(root, 'd/P.md')
    expect(v).toHaveLength(2)
    expect(await readVersion(root, 'd/P.md', v[0].id)).toBe('v2 mới')
  })
  it('rejects bad ids and paths outside the workspace', async () => {
    await expect(readVersion(root, 'd/P.md', '../../x')).rejects.toThrow()
    await expect(listVersions(root, '../x.md')).rejects.toThrow()
  })
})
