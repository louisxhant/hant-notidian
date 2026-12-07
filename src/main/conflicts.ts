import { promises as fs } from 'fs'
import { join, dirname, basename } from 'path'
import { safeJoin } from './workspace'

export interface Conflict {
  original: string // relative path of the page that exists, '/' separated
  copy: string // relative path of the OneDrive conflict copy
  machine: string // machine name taken from the copy's suffix
}

export type Resolution = 'keep-original' | 'keep-copy' | 'merged'

// OneDrive names a conflict copy "<name>-<MACHINE>.md" (machine names are upper case).
const COPY_RE = /^(.+?)-([A-Z0-9][A-Z0-9_-]*)\.md$/

export function parseConflictName(file: string): { base: string; machine: string } | null {
  const m = COPY_RE.exec(file)
  return m ? { base: `${m[1]}.md`, machine: m[2] } : null
}

async function walk(root: string, dir: string, out: Conflict[]): Promise<void> {
  const entries = await fs.readdir(join(root, dir), { withFileTypes: true })
  const names = new Set(entries.filter((e) => e.isFile()).map((e) => e.name))
  for (const e of entries) {
    if (e.name.startsWith('.') || e.name === 'assets') continue
    const rel = dir ? `${dir}/${e.name}` : e.name
    if (e.isDirectory()) {
      await walk(root, rel, out)
      continue
    }
    const parsed = parseConflictName(e.name)
    if (parsed && names.has(parsed.base)) {
      out.push({ original: dir ? `${dir}/${parsed.base}` : parsed.base, copy: rel, machine: parsed.machine })
    }
  }
}

export async function listConflicts(root: string): Promise<Conflict[]> {
  const out: Conflict[] = []
  await walk(root, '', out)
  return out.sort((a, b) => a.original.localeCompare(b.original, 'vi'))
}

async function archive(root: string, rel: string): Promise<void> {
  const dir = join(root, '.workspace', 'conflicts')
  await fs.mkdir(dir, { recursive: true })
  const stamp = new Date().toISOString().replace(/[:.]/g, '-')
  await fs.rename(safeJoin(root, rel), join(dir, `${stamp}-${basename(rel)}`))
}

/**
 * Resolve a conflict. The unchosen version is moved to .workspace/conflicts/,
 * never deleted. The result is always written to the original path.
 */
export async function resolveConflict(root: string, c: Conflict, how: Resolution, merged?: string): Promise<void> {
  const original = safeJoin(root, c.original)
  const copy = safeJoin(root, c.copy)
  if (dirname(original) !== dirname(copy)) throw new Error('Bản xung đột không cùng thư mục với trang gốc')
  if (how === 'keep-original') {
    await archive(root, c.copy)
  } else if (how === 'keep-copy') {
    await archive(root, c.original)
    await fs.rename(copy, original)
  } else {
    if (merged === undefined) throw new Error('Thiếu nội dung đã gộp')
    await archive(root, c.original)
    await archive(root, c.copy)
    const tmp = `${original}.${process.pid}.tmp`
    await fs.writeFile(tmp, merged, 'utf8')
    await fs.rename(tmp, original)
  }
}
