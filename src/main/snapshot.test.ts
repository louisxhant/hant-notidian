import { describe, it, expect, beforeEach } from 'vitest'
import { mkdtempSync, readFileSync, utimesSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { writePage } from './workspace'
import { createSnapshot, snapshotIfDue, listSnapshots, restoreSnapshot, KEEP, WEEK_MS } from './snapshot'
import { makeZip, readZip, safeEntryPath } from './zip'

let root: string
let dir: string
beforeEach(async () => {
  root = mkdtempSync(join(tmpdir(), 'ws-'))
  dir = mkdtempSync(join(tmpdir(), 'snap-'))
  await writePage(root, 'Ghi chú/Tiếng Việt.md', {}, 'xin chào')
})

describe('zip', () => {
  it('round-trips names and bytes', () => {
    const e = [{ name: 'a/b.md', data: Buffer.from('x'.repeat(500)) }, { name: 'đ.txt', data: Buffer.from([0, 1, 2]) }]
    const back = readZip(makeZip(e))
    expect(back.map((x) => x.name)).toEqual(['a/b.md', 'đ.txt'])
    expect(back[0].data.toString()).toBe('x'.repeat(500))
    expect([...back[1].data]).toEqual([0, 1, 2])
  })
  it('rejects non-zip and path traversal', () => {
    expect(() => readZip(Buffer.from('nope'.repeat(10)))).toThrow()
    expect(safeEntryPath('/d', '../x')).toBeNull()
    expect(safeEntryPath('/d', 'a/b')).not.toBeNull()
  })
})

describe('snapshot', () => {
  it('creates, skips trash, and restores into a new folder', async () => {
    await writePage(root, '.workspace/trash/x/old.md', {}, 'bin')
    const s = await createSnapshot(root, dir)
    const names = readZip(readFileSync(s.file)).map((e) => e.name)
    expect(names).toContain('Ghi chú/Tiếng Việt.md')
    expect(names.some((n) => n.includes('trash'))).toBe(false)
    const out = await restoreSnapshot(s.file, tmpdir(), 'ws-' + Date.now())
    expect(readFileSync(join(out, 'Ghi chú', 'Tiếng Việt.md'), 'utf8')).toContain('xin chào')
  })
  it('keeps only the newest 8', async () => {
    for (let i = 0; i < KEEP + 3; i++) await createSnapshot(root, dir, new Date(2026, 0, 1 + i))
    const l = await listSnapshots(dir)
    expect(l).toHaveLength(KEEP)
    expect(l[0].name).toContain('20260111')
  })
  it('only snapshots when the last one is over a week old', async () => {
    const t0 = new Date(2026, 5, 1)
    const first = await snapshotIfDue(root, dir, t0)
    expect(first).not.toBeNull()
    expect(await snapshotIfDue(root, dir, new Date(t0.getTime() + 1000))).toBeNull()
    const old = new Date(Date.now() - WEEK_MS - 5000)
    utimesSync(first!.file, old, old)
    expect(await snapshotIfDue(root, dir)).not.toBeNull()
  })
})
