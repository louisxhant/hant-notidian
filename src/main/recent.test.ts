import { describe, it, expect } from 'vitest'
import { mkdtempSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { existsSync } from 'fs'
import { pushRecent, addRecent, appendRecent, loadRecent, existingOnly, removeRecent } from './recent'

describe('recent workspaces', () => {
  it('puts newest first and dedupes ignoring case', () => {
    expect(pushRecent(['C:\\a', 'C:\\b'], 'c:\\A')).toEqual(['c:\\A', 'C:\\b'])
  })
  it('keeps at most 8', () => {
    let l: string[] = []
    for (let i = 0; i < 12; i++) l = pushRecent(l, `d${i}`)
    expect(l).toHaveLength(8)
    expect(l[0]).toBe('d11')
  })
  it('persists, and tolerates missing files', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'rc-'))
    const f = join(dir, 'sub', 'recent.json')
    expect(await loadRecent(f)).toEqual([])
    await addRecent(f, 'x')
    expect(await addRecent(f, 'y')).toEqual(['y', 'x'])
    expect(await loadRecent(f)).toEqual(['y', 'x'])
  })
  it('filters folders that vanished', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'rc-'))
    expect(await existingOnly([dir, join(dir, 'gone')])).toEqual([dir])
  })
  it('forgets a workspace without touching its folder', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'rc-'))
    const ws = mkdtempSync(join(tmpdir(), 'ws-'))
    const f = join(dir, 'recent.json')
    await addRecent(f, ws)
    await addRecent(f, 'khác')
    expect(await removeRecent(f, ws.toUpperCase())).toEqual(['khác'])
    expect(existsSync(ws)).toBe(true)
  })

  it('appends at the end; a full list gives up its last other entry; changes at once lose nothing', async () => {
    const f = join(mkdtempSync(join(tmpdir(), 'nt-rec-')), 'recent.json')
    for (let i = 8; i >= 1; i--) await addRecent(f, `w${i}`)
    expect(await appendRecent(f, 'hkb')).toEqual(['w1', 'w2', 'w3', 'w4', 'w5', 'w6', 'w7', 'hkb'])
    expect(await appendRecent(f, 'HKB')).toHaveLength(8) // already there
    await Promise.all([appendRecent(f, 'other'), addRecent(f, 'w5')])
    const list = await loadRecent(f)
    expect(list[0]).toBe('w5')
    expect(list).toContain('other')
  })
})
