import { promises as fs } from 'fs'
import { dirname, resolve } from 'path'
import { execFile } from 'child_process'

/**
 * OneDrive Files On-Demand (and other Windows cloud providers) leave "cloud-only" placeholder files:
 * the name, size and dates are on disk, the content is not. Reading such a file makes the provider
 * download it, so scans (sidebar, databases, search, link rewrites, snapshots) skip their content and
 * a file is read only when the user opens it. `stat` and directory listings never download anything.
 */
export const RECALL_ON_DATA_ACCESS = 0x400000
export const RECALL_ON_OPEN = 0x40000
export const OFFLINE = 0x1000
export const PLACEHOLDER_MASK = RECALL_ON_DATA_ACCESS | RECALL_ON_OPEN | OFFLINE

/** Do these Windows file attributes mark a cloud-only placeholder? */
export const isPlaceholderAttr = (attrs: number): boolean => (attrs & PLACEHOLDER_MASK) !== 0

export interface CloudDeps {
  platform: NodeJS.Platform
  /** Size and allocated blocks of a file; never opens its content. */
  stat: (file: string) => Promise<{ size: number; blocks: number }>
  /** Folders kept by a cloud provider (OneDrive, SharePoint libraries, …). */
  syncRoots: () => Promise<string[]>
  /** Absolute paths of the placeholder files in `dir` (and below it when `recursive`). One call per folder or tree, never per file. */
  listPlaceholders: (dir: string, recursive: boolean) => Promise<string[]>
}

type Run = (cmd: string, args: string[], env?: Record<string, string>) => Promise<string>
const run: Run = (cmd, args, env) => new Promise((ok, fail) => execFile(cmd, args, { timeout: 60000, maxBuffer: 32 * 1024 * 1024, windowsHide: true, env: env ? { ...process.env, ...env } : process.env }, (e, out) => (e ? fail(e) : ok(String(out)))))
const ps = (script: string, env?: Record<string, string>) => run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', `[Console]::OutputEncoding=[Text.Encoding]::UTF8; ${script}`], env)
const lines = (out: string) => out.split(/\r?\n/).map((l) => l.trim()).filter(Boolean)

/** Every sync root registered with Windows' cloud files API, plus the OneDrive folders in the environment. */
async function windowsSyncRoots(): Promise<string[]> {
  const env = [process.env['OneDrive'], process.env['OneDriveCommercial'], process.env['OneDriveConsumer']].filter((d): d is string => !!d)
  const script = "Get-ChildItem 'HKLM:\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Explorer\\SyncRootManager' -ErrorAction SilentlyContinue | ForEach-Object { Get-ItemProperty -LiteralPath (Join-Path $_.PSPath 'UserSyncRoots') -ErrorAction SilentlyContinue } | ForEach-Object { $_.PSObject.Properties | Where-Object { $_.Name -notlike 'PS*' } | ForEach-Object { $_.Value } }"
  const reg = await ps(script).then(lines, () => [] as string[])
  return [...new Set([...env, ...reg])]
}

async function windowsPlaceholders(dir: string, recursive: boolean): Promise<string[]> {
  // the folder goes in through the environment, so no quoting of the path is needed
  const script = `Get-ChildItem -LiteralPath $env:NOTIDIAN_SCAN_DIR -Force -File ${recursive ? '-Recurse ' : ''}-ErrorAction SilentlyContinue | Where-Object { $_.Attributes.value__ -band ${PLACEHOLDER_MASK} } | ForEach-Object { $_.FullName }`
  return lines(await ps(script, { NOTIDIAN_SCAN_DIR: resolve(dir) }))
}

const TTL_MS = 10_000
const ROOTS_TTL_MS = 10 * 60_000
let rootsCache: { at: number; roots: Promise<string[]> } | null = null
const listCache = new Map<string, { at: number; list: Promise<string[]> }>()

const defaults: CloudDeps = {
  // this module also ends up in the renderer bundle (through shared modules), where there is no process
  platform: typeof process === 'undefined' ? ('browser' as NodeJS.Platform) : process.platform,
  stat: (file) => fs.stat(file),
  syncRoots: () => {
    if (!rootsCache || Date.now() - rootsCache.at > ROOTS_TTL_MS) rootsCache = { at: Date.now(), roots: windowsSyncRoots() }
    return rootsCache.roots
  },
  listPlaceholders: (dir, recursive) => {
    // scans that follow each other closely (a cell edit re-reads its database) share one listing
    const key = `${recursive ? 'r' : 'd'}|${norm(dir)}`
    const hit = listCache.get(key)
    if (hit && Date.now() - hit.at < TTL_MS) return hit.list
    const list = windowsPlaceholders(dir, recursive)
    listCache.set(key, { at: Date.now(), list })
    list.catch(() => listCache.delete(key))
    return list
  }
}

let deps: CloudDeps = defaults

/** Replace how placeholders are detected (tests); `null` restores the real detection. */
export function setCloudDeps(d: Partial<CloudDeps> | null): void {
  deps = d ? { ...defaults, ...d } : defaults
  listCache.clear()
}

/** Forget cached listings: a file the user opened has been downloaded. */
export function forgetCloudListings(): void {
  listCache.clear()
}

const norm = (p: string) => resolve(p).replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase()
const inside = (file: string, dir: string) => { const f = norm(file); const d = norm(dir); return f === d || f.startsWith(`${d}/`) }

export interface CloudScan {
  /** Is this file a cloud-only placeholder whose content must not be read during a scan? */
  isCloudOnly(file: string): Promise<boolean>
}

/**
 * One scan over `scope` (a folder): the placeholder listing is fetched at most once per folder,
 * and only when a file looks like it could be one. Elsewhere than Windows nothing is ever cloud-only.
 */
export function cloudScan(scope: string, recursive = true): CloudScan {
  const d = deps
  let roots: Promise<string[]> | null = null
  const lists = new Map<string, Promise<Set<string>>>()
  const listing = (dir: string, rec: boolean) => {
    const key = `${rec ? 'r' : 'd'}|${norm(dir)}`
    if (!lists.has(key)) lists.set(key, d.listPlaceholders(dir, rec).then((l) => new Set(l.map(norm)), () => new Set<string>()))
    return lists.get(key)!
  }
  return {
    async isCloudOnly(file) {
      if (d.platform !== 'win32') return false
      const st = await d.stat(file).catch(() => null)
      // nothing to download, or the content already takes space on disk
      if (!st || st.size === 0 || st.blocks > 0) return false
      // a tiny local file can have no blocks of its own too (kept in the file table): ask Windows
      roots ??= d.syncRoots().catch(() => [] as string[])
      if (!(await roots).some((r) => inside(file, r))) return false
      const covered = recursive ? inside(file, scope) : norm(dirname(file)) === norm(scope)
      const set = covered ? await listing(scope, recursive) : await listing(dirname(file), false)
      return set.has(norm(file))
    }
  }
}
