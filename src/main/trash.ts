import { promises as fs } from 'fs'
import { join, dirname, basename, relative } from 'path'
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
  for (const n of names.filter((x) => x.endsWith('.json'))) {
    try {
      const meta = JSON.parse(await fs.readFile(join(dir(root), n), 'utf8'))
      out.push({ id: n.replace(/\.json$/, ''), original: meta.original, deletedAt: meta.deletedAt })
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
  const base = target.replace(/\.md$/, '')
  for (let i = 0; await fs.access(target).then(() => true, () => false); i++) {
    target = `${base}(khôi phục${i ? ' ' + (i + 1) : ''}).md`
  }
  await fs.rename(join(dir(root), id), target)
  await fs.rm(join(dir(root), `${id}.json`))
  return relative(root, target).split('\\').join('/')
}

/** Permanently remove one trashed entry (only inside the trash folder). */
export async function purge(root: string, id: string): Promise<void> {
  if (badId(id)) throw new Error('Mã không hợp lệ')
  await fs.rm(join(dir(root), id), { force: true })
  await fs.rm(join(dir(root), `${id}.json`), { force: true })
}
