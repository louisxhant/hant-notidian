import { promises as fs } from 'fs'
import { join } from 'path'
import { DatabaseSync } from 'node:sqlite'
import matter from 'gray-matter'
import { cloudScan } from './cloudfiles'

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
      const cloud = cloudScan(root)
      for (const [path, mtime] of found) {
        if (known.get(path) === mtime) continue
        // a cloud-only page is indexed by its name only; reading it would make OneDrive download it.
        // Downloading does not change mtime, so it is stored as CLOUD_MTIME and looked at again next time.
        const cloudOnly = await cloud.isCloudOnly(join(root, path))
        if (cloudOnly && known.get(path) === CLOUD_MTIME) continue
        const { title, body } = cloudOnly ? { title: fileTitle(path), body: '' } : extract(path, await fs.readFile(join(root, path), 'utf8'))
        del.run(path)
        ins.run(path, title, body, foldD(`${title}
${body}`))
        upF.run(path, cloudOnly ? CLOUD_MTIME : mtime)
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
        `SELECT path, title, snippet(pages, 2, char(2), char(3), '…', 12) AS snippet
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

/** mtime stored for a page indexed by name only because it was cloud-only. */
export const CLOUD_MTIME = -1
const fileTitle = (path: string) => path.split('/').pop()!.replace(/\.md$/, '')

export function extract(path: string, raw: string): { title: string; body: string } {
  const parsed = matter(raw)
  const fm = parsed.data as Record<string, unknown>
  const heading = /^#\s+(.+)$/m.exec(parsed.content)?.[1]
  const fallback = fileTitle(path)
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

export type HitKind = 'page' | 'row' | 'db'
export interface TypedHit extends SearchHit { kind: HitKind; where: string }

/** Undo Markdown escapes such as \[TNK\] so titles read as written. */
export const unescapeMd = (s: string) => s.replace(/\\([\\`*_{}[\]()#+\-.!|<>~])/g, '$1')

/**
 * Say what each hit is: a page, or a row of a database (the folder holds schema.json),
 * and where it lives; databases whose name matches come first.
 */
export async function typeHits(hits: SearchHit[], query: string, dbs: { path: string; name: string }[]): Promise<TypedHit[]> {
  const fold = (s: string) => foldD(s).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
  const byPath = new Map(dbs.map((d) => [d.path, d.name]))
  const words = fold(query).split(/\s+/).filter(Boolean)
  const dbHits: TypedHit[] = words.length
    ? dbs.filter((d) => words.every((w) => fold(d.name).includes(w))).map((d) => ({ path: d.path, title: d.name, snippet: '', kind: 'db' as const, where: d.path.includes('/') ? d.path.slice(0, d.path.lastIndexOf('/')) : '' }))
    : []
  const typed = hits.map((h): TypedHit => {
    const dir = h.path.includes('/') ? h.path.slice(0, h.path.lastIndexOf('/')) : ''
    const db = byPath.get(dir)
    return { ...h, title: unescapeMd(h.title), snippet: unescapeMd(h.snippet), kind: db !== undefined ? 'row' : 'page', where: db ?? dir }
  })
  return [...dbHits, ...typed]
}
