/**
 * Pages under `HKB/` are HKB documents, read and written in HKB (hant-notidian#86): these handlers stand in for the
 * workspace ones on such paths and pass every other path through. The Tasks database (`HKB/Tasks`) is still a
 * folder of rows (its own mirror), so it is left to the workspace handlers.
 */
import { promises as fs } from 'fs'
import { join } from 'path'
import type { PageNode } from '../main/workspace'
import type { TypedHit } from '../main/search'
import { foldD } from '../main/search'
import { extractLinks, findPage, resolveFromPage } from '../main/linkpaths'
import { docPath, slugName, type HkbDocs } from './hkbDocs'

type Handler = (...args: any[]) => unknown

const NOT_HERE = (what: string) => new Error(`Tài liệu HKB: ${what} làm trên HKB, Notes chưa hỗ trợ`)
const stem = (p: string) => p.slice(p.lastIndexOf('/') + 1).replace(/\.md$/, '')
const fold = (s: string) => foldD(s).normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()
/** A path in the part of `HKB/` that holds documents (not the Tasks database or its old conflicts). */
const inDocs = (rel: unknown): rel is string => typeof rel === 'string' && rel.startsWith('HKB/') && !/^HKB\/(Tasks|Xung đột)(\/|$)/.test(rel)
const titleOf = (body: string, path: string) => /^#\s+(.+)$/m.exec(body)?.[1]?.trim() || stem(path)

interface TreeNode { name: string; path: string; isDir: boolean; kind?: string; children?: TreeNode[] }

/**
 * HKB documents as page nodes under `HKB`, merged into a workspace tree (which holds `HKB/Tasks`): the page list, or
 * the "Thư mục" tree, where `open` names the folders whose contents are shown (null: all).
 */
export function withDocs<T extends TreeNode>(tree: T[], paths: string[], open: string[] | null = null): T[] {
  if (!paths.length) return tree
  const shown = (dir: string) => !open || open.includes(dir)
  // a copy: the tree handed in may be a cached one, and must not gain HKB documents twice
  const found = tree.find((n) => n.isDir && n.path === 'HKB')
  const top: TreeNode = found ? structuredClone(found) : { name: 'HKB', path: 'HKB', isDir: true }
  const out = (found ? tree.map((n) => (n === found ? top : n)) : [...tree, top]) as T[]
  if (!shown('HKB')) return out
  top.children ??= []
  const dirs = new Map<string, TreeNode>([['HKB', top]])
  /** The folder node, or null when a folder above it (or it) is closed. */
  const dirOf = (path: string): TreeNode | null => {
    const known = dirs.get(path)
    if (known) return known
    const parent = dirOf(path.slice(0, path.lastIndexOf('/')))
    if (!parent?.children) return null
    let node = parent.children.find((n) => n.isDir && n.path === path)
    if (!node) { node = { name: path.slice(path.lastIndexOf('/') + 1), path, isDir: true }; parent.children.push(node) }
    if (shown(path)) node.children ??= []
    dirs.set(path, node)
    return node
  }
  for (const p of paths) {
    const rel = `HKB/${p}`
    const dir = dirOf(rel.slice(0, rel.lastIndexOf('/')))
    if (dir?.children && !dir.children.some((n) => n.path === rel)) dir.children.push({ name: stem(p), path: rel, isDir: false, kind: 'page' })
  }
  const sort = (nodes: TreeNode[]) => {
    nodes.sort((a, b) => Number(b.isDir) - Number(a.isDir) || a.name.localeCompare(b.name, 'vi'))
    for (const n of nodes) if (n.children) sort(n.children)
  }
  sort(top.children)
  return out
}

/** Search HKB documents the way the workspace index matches: every word, accents ignored. */
export function searchDocs(docs: HkbDocs, q: string): TypedHit[] {
  const words = fold(q).split(/\s+/).filter(Boolean)
  if (!words.length) return []
  const out: TypedHit[] = []
  for (const p of docs.list()) {
    const d = docs.get(p)
    if (!d) continue
    const hay = fold(`${p}\n${d.body}`)
    if (!words.every((w) => hay.includes(w))) continue
    const at = fold(d.body).indexOf(words[0])
    const snippet = at < 0 ? '' : d.body.slice(Math.max(0, at - 60), at + 100).replace(/\s+/g, ' ').trim()
    const rel = `HKB/${p}`
    out.push({ path: rel, title: titleOf(d.body, p), snippet, kind: 'page', where: rel.slice(0, rel.lastIndexOf('/')) })
  }
  return out
}

export function hkbHandlers(orig: Record<string, Handler>, docs: HkbDocs): Record<string, Handler> {
  const hkbPages = () => docs.list().map((p) => `HKB/${p}`)
  /** What HKB documents cannot do from Notes yet: refused on them, unchanged on every other page. */
  const refuse = (channel: string, what: string) => (rel: unknown, ...rest: unknown[]) => {
    if (inDocs(rel) || rel === 'HKB') throw NOT_HERE(what)
    return orig[channel](rel, ...rest)
  }
  const pass = (channel: string, onDoc: (path: string, ...rest: any[]) => unknown) => async (rel: unknown, ...rest: unknown[]) => {
    const p = typeof rel === 'string' ? docPath(rel) : null
    if (p === null) return orig[channel](rel, ...rest)
    await docs.ready()
    return onDoc(p, ...rest)
  }
  const need = (p: string) => {
    const d = docs.get(p)
    if (!d) throw new Error(`Không có tài liệu HKB ${p}`)
    return d
  }
  return {
    'pages:list': async (...args: unknown[]) => {
      const tree = (await orig['pages:list'](...args)) as PageNode[]
      await docs.ready()
      return withDocs(tree, docs.list())
    },
    'files:list': async (open?: string[] | null) => {
      const tree = (await orig['files:list'](open)) as TreeNode[]
      await docs.ready()
      return withDocs(tree, docs.list(), Array.isArray(open) ? open : null)
    },
    'files:readText': refuse('files:readText', 'mở dạng văn bản'),
    'files:writeText': refuse('files:writeText', 'sửa dạng văn bản'),
    // nothing is written to the workspace under HKB/ (it would not reach HKB), and documents do not move
    'files:create': (rel: unknown, ...rest: unknown[]) => {
      if (inDocs(rel)) throw NOT_HERE('tạo tệp')
      return orig['files:create'](rel, ...rest)
    },
    'files:move': (rel: unknown, toDir: unknown, ...rest: unknown[]) => {
      if (inDocs(rel) || inDocs(toDir) || toDir === 'HKB') throw NOT_HERE('chuyển chỗ')
      return orig['files:move'](rel, toDir, ...rest)
    },
    'pages:read': pass('pages:read', (p) => {
      const d = need(p)
      return { path: `HKB/${p}`, data: {}, body: d.body, hkb: { version: d.version, readonly: d.readonly } }
    }),
    'pages:readRaw': pass('pages:readRaw', (p) => need(p).body),
    // frontmatter (icon, comment ids) is Notidian's: HKB documents keep only their text
    'pages:write': pass('pages:write', (p, _data: unknown, body: string, base?: string | null) => docs.save(p, String(body), base ?? null).then((version) => ({ hkb: { version } }))),
    'pages:create': async (rel: unknown, ...rest: unknown[]) => {
      if (!inDocs(rel)) return orig['pages:create'](rel, ...rest)
      await docs.ready()
      const dir = rel.slice(4, rel.lastIndexOf('/') + 1) // '' or 'knowledge/'
      const typed = stem(rel)
      const base = slugName(typed)
      let path = `${dir}${base}.md`
      for (let i = 2; docs.get(path); i++) path = `${dir}${base}-${i}.md`
      await docs.create(path, `# ${typed}\n`)
      return `HKB/${path}`
    },
    'pages:syncTitle': pass('pages:syncTitle', (p) => ({ path: `HKB/${p}`, renamed: false })),
    'pages:relinkPending': (from: string, to: string, page: string, text: string) =>
      docPath(page) !== null ? text : orig['pages:relinkPending'](from, to, page, text),
    'pages:rename': refuse('pages:rename', 'đổi tên'),
    'pages:delete': refuse('pages:delete', 'xoá'),
    'pages:duplicate': refuse('pages:duplicate', 'nhân bản'),
    'pages:setIcon': refuse('pages:setIcon', 'đặt icon'),
    'history:list': pass('history:list', () => []),
    'history:read': refuse('history:read', 'xem lịch sử'),
    'history:restore': refuse('history:restore', 'khôi phục phiên bản'),
    'comments:list': pass('comments:list', () => []),
    'comments:add': refuse('comments:add', 'bình luận'),
    'comments:reply': refuse('comments:reply', 'bình luận'),
    'comments:resolve': refuse('comments:resolve', 'bình luận'),
    'attach:save': refuse('attach:save', 'đính kèm tệp'),
    'links:pages': async () => {
      const disk = (await orig['links:pages']()) as string[]
      await docs.ready()
      return [...disk, ...hkbPages()]
    },
    'links:backlinks': async (page: string) => {
      const disk = (await orig['links:backlinks'](page)) as { path: string; title: string }[]
      await docs.ready()
      const all = [...(await orig['links:pages']() as string[]), ...hkbPages()]
      const out = [...disk]
      for (const p of docs.list()) {
        const rel = `HKB/${p}`
        if (rel === page) continue
        const body = docs.get(p)?.body ?? ''
        if (extractLinks(body).some((l) => (l.kind === 'wiki' ? findPage(l.target, all, rel) : resolveFromPage(rel, l.target)) === page)) out.push({ path: rel, title: rel.replace(/\.md$/, '') })
      }
      return out.sort((a, b) => a.path.localeCompare(b.path, 'vi'))
    },
    'search:query': async (q: string) => {
      const hits = (await orig['search:query'](q)) as TypedHit[]
      await docs.ready()
      return [...hits, ...searchDocs(docs, String(q))]
    }
  }
}

/**
 * Before hant-notidian#86 the documents were copied under `HKB/`: those copies (and `-NOTIDIAN` conflict copies)
 * are moved out of the workspace into the data folder, so nothing is lost and nothing is shown twice. The Tasks
 * database and the old task conflicts stay.
 */
export async function moveOldCopies(workspace: string, dataDir: string, now = new Date()): Promise<string | null> {
  const from = join(workspace, 'HKB')
  const entries = await fs.readdir(from, { withFileTypes: true }).catch(() => [])
  const moving = entries.filter((e) => e.name !== 'Tasks' && e.name !== 'Xung đột')
  if (!moving.length) return null
  const to = join(dataDir, `hkb-old-${now.toISOString().replace(/[-:]/g, '').slice(0, 15)}`)
  await fs.mkdir(to, { recursive: true })
  for (const e of moving) {
    const src = join(from, e.name)
    const dst = join(to, e.name)
    await fs.rename(src, dst).catch(async (err: NodeJS.ErrnoException) => {
      if (err.code !== 'EXDEV') throw err
      await fs.cp(src, dst, { recursive: true }) // another disk: copy, then remove
      await fs.rm(src, { recursive: true, force: true })
    })
  }
  return to
}
