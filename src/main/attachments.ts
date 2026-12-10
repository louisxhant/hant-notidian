import { promises as fs } from 'fs'
import { join, extname, basename } from 'path'
import { safeJoin, listPages, type PageNode } from './workspace'
import { relFromPage, resolveFromPage, extractLinks, findPage } from './linkpaths'
import { readConfig } from './config'

export const MAX_BYTES = 25 * 1024 * 1024
const ALLOWED = new Set(['.png', '.jpg', '.jpeg', '.gif', '.webp', '.svg', '.pdf', '.txt', '.csv', '.zip', '.docx', '.xlsx', '.pptx'])
export const isImage = (name: string) => /\.(png|jpe?g|gif|webp|svg)$/i.test(name)

/** Keep letters (incl. Vietnamese), digits, space, dot, dash, underscore; no path parts. */
export function safeFileName(name: string): string {
  const base = basename(name.replace(/\\/g, '/')).replace(/[^\p{L}\p{N} ._-]/gu, '_').replace(/^\.+/, '').trim()
  return base || 'tep'
}

export interface Attached { path: string; href: string; image: boolean; name: string }

/** Save a pasted/picked file into the workspace's attachments folder; never overwrites. */
export async function saveAttachment(root: string, pageRel: string, name: string, bytes: Uint8Array): Promise<Attached> {
  if (bytes.byteLength > MAX_BYTES) throw new Error('Tệp lớn hơn 25 MB')
  const clean = safeFileName(name)
  const ext = extname(clean).toLowerCase()
  if (!ALLOWED.has(ext)) throw new Error(`Không hỗ trợ đính kèm tệp ${ext || 'không có phần mở rộng'}`)
  const folder = (await readConfig(root)).attachments.replace(/\/$/, '')
  const dir = safeJoin(root, folder)
  await fs.mkdir(dir, { recursive: true })
  const stem = clean.slice(0, clean.length - ext.length)
  let file = clean
  for (let i = 2; await fs.access(join(dir, file)).then(() => true, () => false); i++) file = `${stem}-${i}${ext}`
  await fs.writeFile(join(dir, file), bytes, { flag: 'wx' })
  const path = `${folder}/${file}`
  return { path, href: relFromPage(pageRel, path), image: isImage(file), name: file }
}

function flatten(nodes: PageNode[], out: PageNode[] = []): PageNode[] {
  for (const n of nodes) n.isDir ? flatten(n.children ?? [], out) : out.push(n)
  return out
}

export const allPages = async (root: string) => flatten(await listPages(root)).map((n) => n.path)

export interface Backlink { path: string; title: string }

/**
 * Pages that link to `pageRel` through [[wiki]] or relative Markdown links. Cloud-only pages are not downloaded to look.
 * `extra`: pages that are not files (HKB documents and tasks on the web server), so a [[link]] to one resolves.
 */
export async function backlinks(root: string, pageRel: string, extra: string[] = []): Promise<Backlink[]> {
  const nodes = flatten(await listPages(root))
  const files = nodes.map((n) => n.path)
  const pages = extra.length ? [...files, ...extra] : files
  const cloud = new Set(nodes.filter((n) => n.cloudOnly).map((n) => n.path))
  const out: Backlink[] = []
  for (const p of files) {
    if (p === pageRel || cloud.has(p)) continue
    const text = await fs.readFile(join(root, p), 'utf8')
    const hit = extractLinks(text).some((l) => (l.kind === 'wiki' ? findPage(l.target, pages, p) : resolveFromPage(p, l.target)) === pageRel)
    if (hit) out.push({ path: p, title: p.replace(/\.md$/, '') })
  }
  return out.sort((a, b) => a.path.localeCompare(b.path, 'vi'))
}
