import { describe, it, expect, beforeEach } from 'vitest'
import { mkdtempSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { writePage } from './workspace'
import { findLongPaths, oneDriveInfo, findOnlineOnly, parseOnlineOnly, syncStatus } from './syncstatus'

let root: string
beforeEach(() => { root = mkdtempSync(join(tmpdir(), 'sy-')) })

describe('findLongPaths', () => {
  it('flags only paths over the limit, longest first', async () => {
    await writePage(root, 'ngắn.md', {}, '')
    await writePage(root, 'a'.repeat(30) + '/' + 'b'.repeat(40) + '.md', {}, '')
    const limit = join(root, 'a'.repeat(30)).length + 10
    const found = await findLongPaths(root, limit)
    expect(found.map((f) => f.path)).toEqual(['a'.repeat(30) + '/' + 'b'.repeat(40) + '.md'])
    expect(found[0].length).toBeGreaterThan(limit)
    expect(await findLongPaths(root)).toEqual([])
  })
})

describe('oneDriveInfo', () => {
  it('recognises a workspace inside an OneDrive folder, ignoring case', () => {
    const r = oneDriveInfo('C:\\Users\\An\\OneDrive - FPT\\Notes', { OneDriveCommercial: 'c:\\users\\an\\onedrive - fpt' })
    expect(r.inOneDrive).toBe(true)
  })
  it('does not match a sibling folder with the same prefix', () => {
    expect(oneDriveInfo('C:\\Users\\An\\OneDrive2\\x', { OneDrive: 'C:\\Users\\An\\OneDrive' }).inOneDrive).toBe(false)
  })
  it('is false without any OneDrive variable', () => {
    expect(oneDriveInfo(root, {})).toEqual({ inOneDrive: false })
  })
})

describe('findOnlineOnly', () => {
  it('is empty off Windows without running anything', async () => {
    let ran = false
    expect(await findOnlineOnly(root, 'linux', async () => { ran = true; return '' })).toEqual([])
    expect(ran).toBe(false)
  })
  it('parses the script output into relative paths, skipping .workspace', async () => {
    const out = `${join(root, 'b.md')}\r\n${join(root, 'd', 'a.md')}\r\n${join(root, '.workspace', 'x.md')}\r\n\r\n`
    const list = await findOnlineOnly(root, 'win32', async () => out)
    expect(list).toEqual(['b.md', 'd/a.md'])
    expect(parseOnlineOnly(root, '')).toEqual([])
  })
})

describe('syncStatus', () => {
  it('collects everything for the settings screen', async () => {
    await writePage(root, 'A.md', {}, '')
    await writePage(root, 'A-PC1.md', {}, '')
    const s = await syncStatus(root, 'X:\\idx')
    expect(s.conflicts).toBe(1)
    expect(s.longPaths).toEqual([])
    expect(s.indexDir).toBe('X:\\idx')
    expect(s.oneDrive).toHaveProperty('inOneDrive')
  })
})
