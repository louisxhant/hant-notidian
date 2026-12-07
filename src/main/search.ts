import { promises as fs } from 'fs'
import { join } from 'path'
import { DatabaseSync } from 'node:sqlite'
import matter from 'gray-matter'

export interface SearchHit {
  path: string
  title: string
  snippet: string
}

/**
 * Local full-text index (SQLite FTS5). The index file lives outside the
 * OneDrive workspace (%LOCALAPPDATA%) so a binary file is never synced.
 */
export class SearchIndex {
  private db: DatabaseSync

  constructor(file: string) {
    this.db = new DatabaseSync(file)
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS files (path TEXT PRIMARY KEY, mtime INTEGER NOT NULL);
      CREATE VIRTUAL TABLE IF NOT EXISTS pages USING fts5(path UNINDEXED, title, body, fold, tokenize = 'unicode61 remove_diacritics 2');
    `)
  }

  close(): void {
    this.db.close()
  }

  /** Incremental: only re-reads files whose mtime changed; drops files that vanished. */
  async reindex(root: string): Promise<{ indexed: number; removed: number }> {
    const found = new Map<string, number>()
    await collect(root, '', found)

    const known = new Map<string, number>()
    for (const r of this.db.prepare('SELECT path, mtime FROM files').all() as { path: string; mtime: number }[]) known.set(r.path, r.mtime)

    let indexed = 0
    let removed = 0
    const del = this.db.prepare('DELETE FROM pages WHERE path = ?')
    const delF = this.db.prepare('DELETE FROM files WHERE path = ?')
    const ins = this.db.prepare('INSERT INTO pages (path, title, body, fold) VALUES (?, ?, ?, ?)')
    const upF = this.db.prepare('INSERT OR REPLACE INTO files (path, mtime) VALUES (?, ?)')

    this.db.exec('BEGIN')
    try {
      for (const [path] of known) {
        if (!found.has(path)) {
          del.run(path)
          delF.run(path)
          removed++
        }
      }
      for (const [path, mtime] of found) {
        if (known.get(path) === mtime) continue
        const raw = await fs.readFile(join(root, path), 'utf8')
        const { title, body } = extract(path, raw)
        del.run(path)
        ins.run(path, title, body, foldD(`${title}
${body}`))
        upF.run(path, mtime)
        indexed++
      }
      this.db.exec('COMMIT')
    } catch (e) {
      this.db.exec('ROLLBACK')
      throw e
    }
    return { indexed, removed }
  }

  search(query: string, limit = 20): SearchHit[] {
    const q = toMatch(foldD(query))
    if (!q) return []
    const rows = this.db
      .prepare(
        `SELECT path, title, snippet(pages, 2, '[', ']', '…', 12) AS snippet
         FROM pages WHERE pages MATCH ? ORDER BY bm25(pages, 0, 5, 1, 1) LIMIT ?`
      )
      .all(q, limit) as unknown as SearchHit[]
    return rows
  }
}

/** FTS5's diacritic removal does not fold đ/Đ, so a folded copy is indexed too. */
export function foldD(text: string): string {
  return text.replace(/đ/g, 'd').replace(/Đ/g, 'D')
}

/** Turn free text into a safe FTS5 query: every word is a quoted prefix term. */
export function toMatch(query: string): string {
  const words = query.split(/[\s"'*():^-]+/).filter(Boolean)
  return words.map((w) => `"${w}"*`).join(' ')
}

export function extract(path: string, raw: string): { title: string; body: string } {
  const parsed = matter(raw)
  const fm = parsed.data as Record<string, unknown>
  const heading = /^#\s+(.+)$/m.exec(parsed.content)?.[1]
  const fallback = path.split('/').pop()!.replace(/\.md$/, '')
  const title = (typeof fm.title === 'string' && fm.title) || heading || fallback
  const props = Object.values(fm).filter((v) => typeof v === 'string' || typeof v === 'number').join(' ')
  return { title, body: `${props}\n${parsed.content}` }
}

async function collect(root: string, dir: string, out: Map<string, number>): Promise<void> {
  for (const e of await fs.readdir(join(root, dir), { withFileTypes: true })) {
    if (e.name.startsWith('.') || e.name === 'assets') continue
    const rel = dir ? `${dir}/${e.name}` : e.name
    if (e.isDirectory()) await collect(root, rel, out)
    else if (e.name.endsWith('.md')) out.set(rel, Math.floor((await fs.stat(join(root, rel))).mtimeMs))
  }
}
