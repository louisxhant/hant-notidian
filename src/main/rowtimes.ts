import { promises as fs } from 'fs'

/**
 * A row made before its database had a "created time" column shows the file's birth time. Rewriting
 * the file (temp file + rename) gives it a new birth time, so write that value into the frontmatter
 * first: the creation time then stays what it was.
 */
export async function keepCreatedTime(file: string, cols: { id: string; type: string }[], data: Record<string, unknown>): Promise<void> {
  const missing = cols.filter((c) => c.type === 'created_time' && (data[c.id] === undefined || data[c.id] === null || data[c.id] === ''))
  if (!missing.length) return
  const st = await fs.stat(file).catch(() => null)
  if (!st) return
  const iso = new Date(st.birthtimeMs || st.mtimeMs).toISOString()
  for (const c of missing) data[c.id] = iso
}
