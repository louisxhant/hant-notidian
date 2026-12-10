import { promises as fs } from 'fs'
import { join, relative, resolve, isAbsolute } from 'path'
import { userInfo } from 'os'
import matter from 'gray-matter'
import { keepCreatedTime } from './rowtimes'
import { cloudScan, forgetCloudListings, type CloudScan } from './cloudfiles'

const osUser = () => { try { return userInfo().username } catch { return '' } }

export interface PageNode {
  name: string
  path: string // relative to workspace root, '/' separated
  isDir: boolean
  icon?: string // frontmatter `icon` of a page
  cloudOnly?: boolean // only in the cloud (OneDrive Files On-Demand): not read until opened
  children?: PageNode[]
}

export interface PageContent {
  path: string
  data: Record<string, unknown>
  body: string
  /** Renderer only: the path the page was opened under, so a rename keeps the same editor. */
  key?: string
}

const IGNORED = (n: string) => n.startsWith('.') || n === 'assets'

export const ASSETS_ONLY = 'Thư mục “assets” chỉ chứa tệp đính kèm: không đặt trang hoặc database vào đó'
/** Inside a folder named "assets" (at any depth), which page lists, databases and search skip. */
export const inAssets = (rel: string) => rel.split('/').includes('assets')
/** A page, or a folder that holds a page or a database at any depth: what must never end up inside "assets". */
export async function holdsPages(root: string, rel: string): Promise<boolean> {
  if (rel.endsWith('.md')) return true // a page is .md in lower case, as everywhere else
  const st = await fs.stat(safeJoin(root, rel)).catch(() => null)
  if (!st?.isDirectory()) return false
  for (const e of await fs.readdir(safeJoin(root, rel), { withFileTypes: true })) {
    if (e.isFile() && (e.name.endsWith('.md') || e.name === 'schema.json')) return true
    if (e.isDirectory() && await holdsPages(root, `${rel}/${e.name}`)) return true
  }
  return false
}

/** Resolve a relative page path inside root; reject anything escaping root. */
export function safeJoin(root: string, rel: string): string {
  const full = resolve(root, rel)
  const r = relative(resolve(root), full)
  if (!r || r.startsWith('..') || isAbsolute(r)) throw new Error('Đường dẫn nằm ngoài workspace')
  return full
}

/**
 * Name and icon of a page for the sidebar. Pages named by id (page-xxxx.md) show the title stored in
 * their frontmatter; any page may carry an `icon`.
 */
export async function pageMeta(root: string, rel: string, stem: string, cloud: CloudScan): Promise<{ name: string; icon?: string; cloudOnly?: boolean }> {
  try {
    // a cloud-only page shows its file name: reading its frontmatter would download it
    if (await cloud.isCloudOnly(join(root, rel))) return { name: stem, cloudOnly: true }
    const raw = await fs.readFile(join(root, rel), 'utf8')
    if (!raw.startsWith('---')) return { name: stem }
    const data = matter(raw).data
    const t = data['title']
    const name = /^page-[0-9a-z]+$/.test(stem) && typeof t === 'string' && t.trim() ? t.trim() : stem
    const icon = typeof data['icon'] === 'string' && data['icon'] ? data['icon'] : undefined
    return icon ? { name, icon } : { name }
  } catch { return { name: stem } }
}

export async function listPages(root: string, dir = '', cloud: CloudScan = cloudScan(join(root, dir))): Promise<PageNode[]> {
  const entries = await fs.readdir(join(root, dir), { withFileTypes: true })
  const nodes: PageNode[] = []
  for (const e of entries) {
    if (IGNORED(e.name)) continue
    const rel = dir ? `${dir}/${e.name}` : e.name
    if (e.isDirectory()) {
      // a folder holding schema.json is a database, shown separately from pages
      const isDb = await fs.access(join(root, rel, 'schema.json')).then(() => true, () => false)
      if (isDb) continue
      nodes.push({ name: e.name, path: rel, isDir: true, children: await listPages(root, rel, cloud) })
    } else if (e.name.endsWith('.md')) {
      nodes.push({ ...(await pageMeta(root, rel, e.name.replace(/\.md$/, ''), cloud)), path: rel, isDir: false })
    }
  }
  return nodes.sort((a, b) => Number(b.isDir) - Number(a.isDir) || a.name.localeCompare(b.name, 'vi'))
}

/** Opening a page reads it, which downloads it when it was cloud-only (only this one file). */
export async function readPage(root: string, rel: string): Promise<PageContent> {
  const raw = await fs.readFile(safeJoin(root, rel), 'utf8')
  forgetCloudListings()
  const parsed = matter(raw)
  return { path: rel, data: parsed.data, body: parsed.content }
}

/** Atomic write: temp file then rename over the original. */
export async function writePage(root: string, rel: string, data: Record<string, unknown>, body: string): Promise<void> {
  const target = safeJoin(root, rel)
  await fs.mkdir(join(target, '..'), { recursive: true })
  // a database row: its properties are edited through the database, so a body save keeps what is on disk
  const schemaFile = join(target, '..', 'schema.json')
  if (await fs.access(schemaFile).then(() => true, () => false)) {
    const onDisk = await fs.readFile(target, 'utf8').then((t) => matter(t).data, () => null)
    if (onDisk) data = onDisk
    // editing the row's page is an edit of the row: "last edited" properties follow
    const cols = await fs.readFile(schemaFile, 'utf8').then((t) => (JSON.parse(t) as { columns?: { id: string; type: string }[] }).columns ?? [], () => [])
    if (onDisk) {
      data = { ...data }
      await keepCreatedTime(target, cols, data)
    }
    for (const c of cols) {
      if (c.type === 'last_edited_time') data = { ...data, [c.id]: new Date().toISOString() }
      if (c.type === 'last_edited_by') data = { ...data, [c.id]: osUser() }
    }
  }
  // the page id (comments hang on it) is not shown in the editor, so a save that omits it must not drop it
  if (data['id'] === undefined) {
    const kept = await fs.readFile(target, 'utf8').then((t) => matter(t).data['id'], () => undefined)
    if (typeof kept === 'string') data = { ...data, id: kept }
  }
  const text = Object.keys(data).length ? matter.stringify(body, data) : body
  const tmp = `${target}.${process.pid}.tmp`
  await fs.writeFile(tmp, text, 'utf8')
  await fs.rename(tmp, target)
}

export interface NewPageOpts { naming?: 'title' | 'id'; template?: string }

const today = () => new Date().toISOString().slice(0, 10)
export const fillTemplate = (tpl: string, title: string) => tpl.replace(/\{\{\s*title\s*\}\}/gi, title).replace(/\{\{\s*date\s*\}\}/gi, today())
export const newPageId = () => `page-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`

/** Create a page and return the path actually used (it differs from `rel` when file names are ids). */
export async function createPage(root: string, rel: string, opts: NewPageOpts = {}): Promise<string> {
  const title = rel.split('/').pop()!.replace(/\.md$/, '')
  const dir = rel.includes('/') ? rel.slice(0, rel.lastIndexOf('/') + 1) : ''
  if (inAssets(dir.replace(/\/$/, ''))) throw new Error(ASSETS_ONLY)
  const useId = opts.naming === 'id'
  const finalRel = useId ? `${dir}${newPageId()}.md` : rel
  const target = safeJoin(root, finalRel)
  try {
    await fs.access(target)
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e
    const tpl = opts.template ?? '# {{title}}\n'
    // with id names the title lives in the frontmatter, so lists and search still show it
    await writePage(root, finalRel, useId ? { title } : {}, fillTemplate(tpl, title))
    return finalRel
  }
  throw new Error('Trang đã tồn tại')
}

export async function readRaw(root: string, rel: string): Promise<string> {
  const raw = await fs.readFile(safeJoin(root, rel), 'utf8')
  forgetCloudListings()
  return raw
}
