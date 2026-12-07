import { promises as fs } from 'fs'
import { join, resolve, relative, isAbsolute, basename } from 'path'

/** Workspace-wide settings, stored in the synced workspace so every machine agrees. */
export interface WorkspaceConfig {
  linkStyle: 'wiki' | 'markdown'
  attachments: string
  saveDebounceMs: number
}

export const DEFAULT_CONFIG: WorkspaceConfig = { linkStyle: 'wiki', attachments: 'assets/', saveDebounceMs: 1500 }

const file = (root: string) => join(root, '.workspace', 'config.json')

export function normalizeConfig(input: Partial<WorkspaceConfig>): WorkspaceConfig {
  const c = { ...DEFAULT_CONFIG, ...input }
  if (c.linkStyle !== 'wiki' && c.linkStyle !== 'markdown') c.linkStyle = DEFAULT_CONFIG.linkStyle
  const ms = Number(c.saveDebounceMs)
  c.saveDebounceMs = Number.isFinite(ms) ? Math.min(Math.max(Math.round(ms), 300), 30000) : DEFAULT_CONFIG.saveDebounceMs
  const a = String(c.attachments ?? '').trim().replace(/\\/g, '/')
  // attachments must stay a relative folder inside the workspace
  const bad = !a || isAbsolute(a) || /^([A-Za-z]:|\/)/.test(a) || a.split('/').includes('..') || a.startsWith('.')
  c.attachments = bad ? DEFAULT_CONFIG.attachments : a.endsWith('/') ? a : `${a}/`
  return c
}

export async function readConfig(root: string): Promise<WorkspaceConfig> {
  try {
    return normalizeConfig(JSON.parse(await fs.readFile(file(root), 'utf8')))
  } catch {
    return { ...DEFAULT_CONFIG }
  }
}

export async function writeConfig(root: string, input: Partial<WorkspaceConfig>): Promise<WorkspaceConfig> {
  const c = normalizeConfig(input)
  await fs.mkdir(join(root, '.workspace'), { recursive: true })
  const tmp = `${file(root)}.${process.pid}.tmp`
  await fs.writeFile(tmp, JSON.stringify(c, null, 2) + '\n', 'utf8')
  await fs.rename(tmp, file(root))
  return c
}

const SKIP = new Set(['.workspace'])

/** Copy every page/database file to dest (a folder outside the workspace). Never overwrites. */
export async function exportWorkspace(root: string, dest: string): Promise<number> {
  const rel = relative(resolve(root), resolve(dest))
  if (!rel.startsWith('..') && !isAbsolute(rel)) throw new Error('Thư mục xuất không được nằm trong workspace')
  const target = join(dest, `${basename(root)}-export`)
  await fs.mkdir(target)
  return copyTree(root, target, (n) => SKIP.has(n))
}

/** Import a folder of .md files (and assets) into the workspace under a new subfolder; never overwrites. */
export async function importFolder(root: string, src: string): Promise<{ folder: string; files: number }> {
  let folder = `Nhập-${basename(src)}`
  for (let i = 2; await exists(join(root, folder)); i++) folder = `Nhập-${basename(src)}-${i}`
  await fs.mkdir(join(root, folder))
  const files = await copyTree(src, join(root, folder), (n) => n.startsWith('.') || n === 'node_modules', true)
  return { folder, files }
}

export async function exists(p: string): Promise<boolean> {
  return fs.access(p).then(() => true, () => false)
}

export async function copyTree(from: string, to: string, skip: (name: string) => boolean, onlyUseful = false): Promise<number> {
  let n = 0
  for (const e of await fs.readdir(from, { withFileTypes: true })) {
    if (skip(e.name)) continue
    const a = join(from, e.name)
    const b = join(to, e.name)
    if (e.isDirectory()) {
      await fs.mkdir(b, { recursive: true })
      n += await copyTree(a, b, skip, onlyUseful)
    } else if (e.isFile()) {
      if (onlyUseful && !/\.(md|json|png|jpe?g|gif|webp|svg|pdf)$/i.test(e.name)) continue
      if (await exists(b)) continue
      await fs.copyFile(a, b)
      n++
    }
  }
  return n
}
