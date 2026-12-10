import { promises as fs } from 'fs'
import { join, dirname } from 'path'
import matter from 'gray-matter'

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

/**
 * `text` about to replace `file` (temp file + rename) when `file` is a database row: a "created time" the row does not
 * store yet is written into it first, as every other row save does. Anything else is returned as it is.
 */
export async function keepRowCreatedTime(file: string, text: string): Promise<string> {
  let cols: { id: string; type: string }[]
  try { cols = JSON.parse(await fs.readFile(join(dirname(file), 'schema.json'), 'utf8')).columns ?? [] } catch { return text }
  if (!cols.some((c) => c.type === 'created_time') || !text.startsWith('---')) return text
  const parsed = matter(text, {})
  const before = JSON.stringify(parsed.data)
  await keepCreatedTime(file, cols, parsed.data)
  return JSON.stringify(parsed.data) === before ? text : matter.stringify(parsed.content, parsed.data)
}
