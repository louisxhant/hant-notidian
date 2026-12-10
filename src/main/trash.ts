import { promises as fs } from 'fs'
import { join, dirname, basename, relative, extname } from 'path'
import { safeJoin } from './workspace'

export interface TrashEntry {
  id: string // stamp-name, also the file name inside .workspace/trash
  original: string // relative path it came from
  deletedAt: string
}

const dir = (root: string) => join(root, '.workspace', 'trash')
const badId = (id: string) => id.includes('/') || id.includes('\\') || id.includes('..')

/** Move a page/row to .workspace/trash with a sidecar recording where it came from. */
export async function moveToTrash(root: string, rel: string): Promise<void> {
  const src = safeJoin(root, rel)
  await fs.mkdir(dir(root), { recursive: true })
  const id = `${Date.now().toString(36)}-${basename(rel)}`
  await fs.rename(src, join(dir(root), id))
  await fs.writeFile(join(dir(root), `${id}.json`), JSON.stringify({ original: rel, deletedAt: new Date().toISOString() }), 'utf8')
}

export async function listTrash(root: string): Promise<TrashEntry[]> {
  let names: string[]
  try {
    names = await fs.readdir(dir(root))
  } catch {
    return []
  }
  const out: TrashEntry[] = []
  const all = new Set(names)
  // `X.json` is the sidecar of the trashed `X` only when `X` is there: a trashed `data.json` is an entry, not a sidecar
  for (const n of names.filter((x) => x.endsWith('.json') && all.has(x.slice(0, -5)))) {
    try {
      const meta = JSON.parse(await fs.readFile(join(dir(root), n), 'utf8'))
      if (typeof meta?.original !== 'string' || typeof meta?.deletedAt !== 'string') continue
      out.push({ id: n.slice(0, -5), original: meta.original, deletedAt: meta.deletedAt })
    } catch {
      /* ignore a broken sidecar */
    }
  }
  return out.sort((a, b) => b.deletedAt.localeCompare(a.deletedAt))
}

/** Put it back where it was; if that name is taken, restore beside it with a "(khôi phục)" suffix. */
export async function restore(root: string, id: string): Promise<string> {
  if (badId(id)) throw new Error('Mã không hợp lệ')
  const meta = JSON.parse(await fs.readFile(join(dir(root), `${id}.json`), 'utf8')) as { original: string }
  let target = safeJoin(root, meta.original)
  await fs.mkdir(dirname(target), { recursive: true })
  // a file keeps its extension after the suffix (ảnh(khôi phục).png); a trashed folder or database has none
  const ext = (await fs.stat(join(dir(root), id)).catch(() => null))?.isFile() ? extname(target) : ''
  const base = target.slice(0, target.length - ext.length)
  for (let i = 0; await fs.access(target).then(() => true, () => false); i++) {
    target = `${base}(khôi phục${i ? ' ' + (i + 1) : ''})${ext}`
  }
  await fs.rename(join(dir(root), id), target)
  await fs.rm(join(dir(root), `${id}.json`))
  return relative(root, target).split('\\').join('/')
}

/** Permanently remove one trashed entry (only inside the trash folder). */
export async function purge(root: string, id: string): Promise<void> {
  if (badId(id)) throw new Error('Mã không hợp lệ')
  await fs.rm(join(dir(root), id), { force: true, recursive: true })
  await fs.rm(join(dir(root), `${id}.json`), { force: true })
}

export const TRASH_DAYS = 30

/** Permanently drop what has been in the trash longer than `days` (30 by default). Returns how many. */
export async function purgeExpired(root: string, now = Date.now(), days = TRASH_DAYS): Promise<number> {
  let n = 0
  for (const e of await listTrash(root)) {
    if (now - Date.parse(e.deletedAt) > days * 86400000) { await purge(root, e.id); n++ }
  }
  return n
}
