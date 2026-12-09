import { promises as fs } from 'fs'
import { join } from 'path'
import { safeJoin } from './workspace'

export interface Version {
  id: string // file name without .md, a compact UTC time stamp
  at: string // ISO time
  size: number
}

export const MIN_GAP_MS = 10 * 60 * 1000
export const KEEP = 20

const dirFor = (root: string, page: string) => {
  safeJoin(root, page) // validates the page path
  return join(root, '.workspace', 'history', page.replace(/\.md$/, '').split('/').join('__'))
}

const stamp = (ms: number) => new Date(ms).toISOString().replace(/[-:]/g, '').replace('.', '')
const fromStamp = (id: string) => {
  const m = /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})(\d{3})Z$/.exec(id)
  return m ? `${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}:${m[6]}.${m[7]}Z` : id
}
const badId = (id: string) => !/^\d{8}T\d{9}Z$/.test(id)

export async function listVersions(root: string, page: string): Promise<Version[]> {
  const dir = dirFor(root, page)
  let names: string[]
  try {
    names = await fs.readdir(dir)
  } catch {
    return []
  }
  const out: Version[] = []
  for (const n of names.filter((x) => x.endsWith('.md'))) {
    const id = n.replace(/\.md$/, '')
    if (badId(id)) continue
    out.push({ id, at: fromStamp(id), size: (await fs.stat(join(dir, n))).size })
  }
  return out.sort((a, b) => b.id.localeCompare(a.id))
}

async function save(root: string, page: string, text: string, now: number): Promise<void> {
  const dir = dirFor(root, page)
  await fs.mkdir(dir, { recursive: true })
  let ms = now
  // never overwrite a snapshot taken in the same millisecond
  while (await fs.access(join(dir, `${stamp(ms)}.md`)).then(() => true, () => false)) ms++
  await fs.writeFile(join(dir, `${stamp(ms)}.md`), text, 'utf8')
  const all = await listVersions(root, page)
  for (const v of all.slice(KEEP)) await fs.rm(join(dir, `${v.id}.md`), { force: true })
}

/**
 * Call before a page is overwritten. Keeps the OLD text as a version when the
 * newest version is older than `gapMs` (so typing does not create a version per
 * save) and the text actually differs from it.
 */
export async function snapshotBefore(root: string, page: string, now = Date.now(), gapMs = MIN_GAP_MS): Promise<boolean> {
  let old: string
  try {
    old = await fs.readFile(safeJoin(root, page), 'utf8')
  } catch {
    return false // new page: nothing to keep
  }
  const [latest] = await listVersions(root, page)
  if (latest) {
    if (now - Date.parse(latest.at) < gapMs) return false
    const same = (await fs.readFile(join(dirFor(root, page), `${latest.id}.md`), 'utf8')) === old
    if (same) return false
  }
  await save(root, page, old, now)
  return true
}

export async function readVersion(root: string, page: string, id: string): Promise<string> {
  if (badId(id)) throw new Error('Mã phiên bản không hợp lệ')
  return fs.readFile(join(dirFor(root, page), `${id}.md`), 'utf8')
}

/** Put a version back as the page; the text it replaces is kept as a new version first. */
export async function restoreVersion(root: string, page: string, id: string, now = Date.now()): Promise<void> {
  const text = await readVersion(root, page, id)
  const target = safeJoin(root, page)
  try {
    await save(root, page, await fs.readFile(target, 'utf8'), now)
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e
  }
  const tmp = `${target}.${process.pid}.tmp`
  await fs.writeFile(tmp, text, 'utf8')
  await fs.rename(tmp, target)
}

/**
 * Keep version history with a page that was renamed or moved: `from`/`to` are a page (.md)
 * or a folder/database. Call it after the move: the pages now under `to` say which histories
 * move, so an unrelated page whose encoded name merely starts the same way is left alone.
 */
export async function moveHistory(root: string, from: string, to: string): Promise<void> {
  const base = join(root, '.workspace', 'history')
  const key = (p: string) => p.replace(/\.md$/, '').split('/').join('__')
  const pages: string[] = []
  const walk = async (rel: string): Promise<void> => {
    const st = await fs.stat(join(root, rel)).catch(() => null)
    if (st?.isDirectory()) for (const n of await fs.readdir(join(root, rel))) await walk(`${rel}/${n}`)
    else if (st && rel.toLowerCase().endsWith('.md')) pages.push(rel)
  }
  await walk(to)
  for (const now of pages) {
    const was = from + now.slice(to.length)
    const src = join(base, key(was))
    const dst = join(base, key(now))
    if (src === dst || !(await fs.access(src).then(() => true, () => false))) continue
    if (await fs.access(dst).then(() => true, () => false)) continue // never mix two pages' versions
    await fs.rename(src, dst)
  }
}
