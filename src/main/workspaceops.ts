import { promises as fs } from 'fs'
import { join, resolve, relative, isAbsolute, basename, sep } from 'path'
import { copyTree, exists } from './config'

/** OneDrive folders Windows announces in the environment (personal, business), without duplicates. */
export function oneDriveFolders(env: Record<string, string | undefined> = process.env): string[] {
  const all = [env['OneDrive'], env['OneDriveConsumer'], env['OneDriveCommercial']].filter((d): d is string => !!d)
  return all.filter((d, i) => all.findIndex((x) => x.toLowerCase() === d.toLowerCase()) === i)
}

/** A new, empty workspace folder `name` inside `parent`. */
export async function createWorkspace(parent: string, name: string): Promise<string> {
  const clean = name.trim().replace(/[\\/:*?"<>|]/g, '-')
  if (!clean || clean === '.' || clean === '..') throw new Error('Tên workspace không hợp lệ')
  const dir = join(parent, clean)
  if (await exists(dir)) {
    if ((await fs.readdir(dir)).length) throw new Error(`Thư mục “${clean}” đã có sẵn trong ${parent}`)
  } else await fs.mkdir(dir, { recursive: true })
  return dir
}

/**
 * Copy the whole workspace (pages, databases, assets, .workspace) into a folder of the same name under
 * `destParent`. The old folder is left untouched so nothing can be lost; nothing is overwritten.
 */
export async function copyWorkspace(root: string, destParent: string): Promise<string> {
  const rel = relative(resolve(root), resolve(destParent))
  // only a real ".." step leaves the workspace: "..backup" is a folder inside it
  if (rel !== '..' && !rel.startsWith(`..${sep}`) && !isAbsolute(rel)) throw new Error('Thư mục đích không được nằm trong workspace')
  const target = join(destParent, basename(root))
  if (await exists(target)) throw new Error(`Đã có “${basename(root)}” trong thư mục đích`)
  await fs.mkdir(target, { recursive: true })
  await copyTree(root, target, () => false)
  return target
}
