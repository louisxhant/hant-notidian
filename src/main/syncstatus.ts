import { promises as fs } from 'fs'
import { join, resolve, relative, win32, posix } from 'path'
import { execFile } from 'child_process'
import { listConflicts } from './conflicts'

/** Windows stops working with paths from 260 chars; warn well before that. */
export const WARN_PATH = 240

export interface LongPath { path: string; length: number }

export async function findLongPaths(root: string, limit = WARN_PATH): Promise<LongPath[]> {
  const out: LongPath[] = []
  const base = resolve(root)
  const walk = async (dir: string): Promise<void> => {
    for (const e of await fs.readdir(join(base, dir), { withFileTypes: true })) {
      const rel = dir ? `${dir}/${e.name}` : e.name
      const length = join(base, rel).length
      if (length > limit) out.push({ path: rel, length })
      if (e.isDirectory()) await walk(rel)
    }
  }
  await walk('')
  return out.sort((a, b) => b.length - a.length)
}

// Windows paths ("C:\\...") must be understood on any OS, so pick the path flavour from the text itself.
const flavour = (p: string) => (/^[A-Za-z]:[\\/]|\\/.test(p) ? win32 : posix)

const inside = (root: string, dir: string) => {
  const m = flavour(root)
  const r = m.relative(m.resolve(dir).toLowerCase(), m.resolve(root).toLowerCase())
  return !r.startsWith('..') && !m.isAbsolute(r)
}

export interface OneDriveInfo { inOneDrive: boolean; folder?: string }

/** Is the workspace inside one of the OneDrive folders Windows sets in the environment? */
export function oneDriveInfo(root: string, env: Record<string, string | undefined> = process.env): OneDriveInfo {
  const dirs = [env['OneDrive'], env['OneDriveCommercial'], env['OneDriveConsumer']].filter((d): d is string => !!d)
  const hit = dirs.find((d) => inside(root, d))
  return hit ? { inOneDrive: true, folder: hit } : { inOneDrive: false }
}

type Run = (cmd: string, args: string[]) => Promise<string>
const realRun: Run = (cmd, args) => new Promise((ok, fail) => execFile(cmd, args, { timeout: 60000, maxBuffer: 16 * 1024 * 1024, windowsHide: true }, (e, out) => (e ? fail(e) : ok(out))))

/**
 * Markdown files that exist only in the cloud (OneDrive Files On-Demand): search
 * and editing would have to download them. Windows only; elsewhere returns [].
 */
export async function findOnlineOnly(root: string, platform = process.platform, run: Run = realRun): Promise<string[]> {
  if (platform !== 'win32') return []
  // RecallOnDataAccess 0x400000, RecallOnOpen 0x40000, Offline 0x1000
  const script = '$r=$args[0]; Get-ChildItem -LiteralPath $r -Recurse -File -Filter *.md -ErrorAction SilentlyContinue | Where-Object { ($_.Attributes.value__ -band 0x440000) -or ($_.Attributes.value__ -band 0x1000) } | ForEach-Object { $_.FullName }'
  const out = await run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script, resolve(root)])
  return parseOnlineOnly(root, out)
}

export function parseOnlineOnly(root: string, out: string): string[] {
  const base = resolve(root)
  return out
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean)
    .map((l) => relative(base, l).split('\\').join('/'))
    .filter((r) => r && !r.startsWith('..') && !r.startsWith('.workspace/'))
    .sort((a, b) => a.localeCompare(b, 'vi'))
}

export interface SyncStatus {
  root: string
  oneDrive: OneDriveInfo
  conflicts: number
  longPaths: LongPath[]
  onlineOnly: string[]
  indexDir: string
}

export async function syncStatus(root: string, indexDir: string): Promise<SyncStatus> {
  const [conflicts, longPaths, onlineOnly] = await Promise.all([
    listConflicts(root),
    findLongPaths(root),
    findOnlineOnly(root).catch(() => [] as string[])
  ])
  return { root, oneDrive: oneDriveInfo(root), conflicts: conflicts.length, longPaths, onlineOnly, indexDir }
}
