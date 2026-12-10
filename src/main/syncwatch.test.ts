import { describe, it, expect, afterEach } from 'vitest'
import { mkdtempSync, renameSync, writeFileSync, mkdirSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { diffStatus, startSyncWatch, type SyncEvent, type SyncWatch } from './syncwatch'
import type { SyncStatus } from './syncstatus'

const st = (p: Partial<SyncStatus> = {}): SyncStatus => ({ root: 'r', oneDrive: { inOneDrive: true }, conflicts: 0, longPaths: [], onlineOnly: [], indexDir: 'i', ...p })

describe('diffStatus', () => {
  it('reports nothing when nothing changed', () => {
    expect(diffStatus(st(), st())).toEqual([])
  })
  it('reports new and cleared conflicts', () => {
    expect(diffStatus(st({ conflicts: 1 }), st({ conflicts: 3 }))).toEqual([{ kind: 'conflicts', added: 2, total: 3 }])
    expect(diffStatus(st({ conflicts: 2 }), st({ conflicts: 0 }))).toEqual([{ kind: 'conflicts-cleared' }])
    expect(diffStatus(st({ conflicts: 2 }), st({ conflicts: 1 }))).toEqual([])
  })
  it('reports files that went online-only or were downloaded', () => {
    const e = diffStatus(st({ onlineOnly: ['a.md', 'b.md'] }), st({ onlineOnly: ['b.md', 'c.md'] }))
    expect(e).toContainEqual({ kind: 'cloud-only', files: ['c.md'] })
    expect(e).toContainEqual({ kind: 'downloaded', files: ['a.md'] })
  })
  it('reports only newly long paths', () => {
    const e = diffStatus(st({ longPaths: [{ path: 'x', length: 250 }] }), st({ longPaths: [{ path: 'x', length: 250 }, { path: 'y', length: 245 }] }))
    expect(e).toEqual([{ kind: 'long-path', paths: ['y'] }])
  })
})

const until = async (cond: () => boolean, ms = 4000) => {
  const t = Date.now()
  while (!cond()) {
    if (Date.now() - t > ms) throw new Error('timeout')
    await new Promise((r) => setTimeout(r, 25))
  }
}

describe('startSyncWatch', () => {
  let w: SyncWatch | undefined
  afterEach(() => w?.stop())

  it('tells about a page changed by someone else, but not about the app’s own save', async () => {
    const root = mkdtempSync(join(tmpdir(), 'sw-'))
    mkdirSync(join(root, 'Dự án'))
    const events: SyncEvent[] = []
    w = startSyncWatch(root, { indexDir: '', onEvent: (e) => events.push(e), status: async () => st(), debounceMs: 60 })
    await new Promise((r) => setTimeout(r, 100))
    await w.ownWrite('Dự án/Mình.md', async () => writeFileSync(join(root, 'Dự án', 'Mình.md'), 'a'))
    writeFileSync(join(root, 'Dự án', 'Khác.md'), 'b')
    await until(() => events.some((e) => e.kind === 'page-changed'))
    await new Promise((r) => setTimeout(r, 300))
    expect(events.filter((e) => e.kind === 'page-changed')).toEqual([{ kind: 'page-changed', path: 'Dự án/Khác.md' }])
  })

  it('tells the tree when a file that is not a page arrives, once for a batch, never for hidden folders', async () => {
    const root = mkdtempSync(join(tmpdir(), 'sw-'))
    mkdirSync(join(root, 'assets'))
    mkdirSync(join(root, '.workspace'))
    const events: SyncEvent[] = []
    w = startSyncWatch(root, { indexDir: '', onEvent: (e) => events.push(e), status: async () => st(), debounceMs: 60 })
    await new Promise((r) => setTimeout(r, 100))
    writeFileSync(join(root, '.workspace', 'x.json'), '{}')
    await new Promise((r) => setTimeout(r, 200))
    expect(events.filter((e) => e.kind === 'files-changed')).toEqual([])
    writeFileSync(join(root, 'assets', 'a.png'), 'a')
    writeFileSync(join(root, 'assets', 'b.png'), 'b')
    await until(() => events.some((e) => e.kind === 'files-changed'))
    await new Promise((r) => setTimeout(r, 200))
    expect(events.filter((e) => e.kind === 'files-changed')).toEqual([{ kind: 'files-changed' }])
  })

  it('the app’s own saves (temp file then rename, a text file written) raise no files-changed', async () => {
    const root = mkdtempSync(join(tmpdir(), 'sw-'))
    const events: SyncEvent[] = []
    w = startSyncWatch(root, { indexDir: '', onEvent: (e) => events.push(e), status: async () => st(), debounceMs: 60 })
    await new Promise((r) => setTimeout(r, 100))
    await w.ownWrite('a.md', async () => { writeFileSync(join(root, 'a.md.4242.tmp'), 'x'); renameSync(join(root, 'a.md.4242.tmp'), join(root, 'a.md')) })
    await w.ownWrite('ghi.txt', async () => { writeFileSync(join(root, 'ghi.txt.4242.tmp'), 'y'); renameSync(join(root, 'ghi.txt.4242.tmp'), join(root, 'ghi.txt')) })
    await new Promise((r) => setTimeout(r, 400))
    expect(events.filter((e) => e.kind === 'files-changed')).toEqual([])
    writeFileSync(join(root, 'ghi.txt'), 'từ máy khác')
    await until(() => events.some((e) => e.kind === 'files-changed'))
  })

  it('reports another machine’s change that lands right after the app’s save', async () => {
    const root = mkdtempSync(join(tmpdir(), 'sw-'))
    const events: SyncEvent[] = []
    w = startSyncWatch(root, { indexDir: '', onEvent: (e) => events.push(e), status: async () => st(), debounceMs: 60 })
    await new Promise((r) => setTimeout(r, 100))
    await w.ownWrite('a.md', async () => writeFileSync(join(root, 'a.md'), 'mine'))
    writeFileSync(join(root, 'a.md'), 'theirs')
    await until(() => events.some((e) => e.kind === 'page-changed'))
  })

  it('re-reads the status after file changes and reports the difference, not the baseline', async () => {
    const root = mkdtempSync(join(tmpdir(), 'sw-'))
    let conflicts = 1 // already there when the watch starts: not news
    const events: SyncEvent[] = []
    w = startSyncWatch(root, { indexDir: '', onEvent: (e) => events.push(e), status: async () => st({ conflicts }), debounceMs: 60 })
    await new Promise((r) => setTimeout(r, 150))
    expect(events).toEqual([])
    conflicts = 2
    writeFileSync(join(root, 'Trang-xung-đột.md'), 'x')
    await until(() => events.some((e) => e.kind === 'conflicts'))
    expect(events).toContainEqual({ kind: 'conflicts', added: 1, total: 2 })
  })

  it('polls too, for changes that raise no file event, and stops cleanly', async () => {
    const root = mkdtempSync(join(tmpdir(), 'sw-'))
    let cloud: string[] = []
    const events: SyncEvent[] = []
    w = startSyncWatch(root, { indexDir: '', onEvent: (e) => events.push(e), status: async () => st({ onlineOnly: cloud }), debounceMs: 60, pollMs: 80, watch: (() => { throw new Error('no recursive watch') }) as never })
    await new Promise((r) => setTimeout(r, 150))
    cloud = ['Ghi chú.md']
    await until(() => events.length > 0)
    expect(events[0]).toEqual({ kind: 'cloud-only', files: ['Ghi chú.md'] })
    w.stop()
    const n = events.length
    cloud = []
    await new Promise((r) => setTimeout(r, 250))
    expect(events.length).toBe(n)
  })
})
