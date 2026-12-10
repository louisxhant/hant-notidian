/**
 * Pages under `HKB/` are HKB documents, read and written in HKB (hant-notidian#86): these handlers stand in for the
 * workspace ones on such paths and pass every other path through. The Tasks database (`HKB/Tasks`, hant-notidian#95)
 * has its own handlers (`hkbTasks.ts`), laid over these.
 */
import { promises as fs } from 'fs'
import { join } from 'path'
import type { PageNode } from '../main/workspace'
import type { TypedHit } from '../main/search'
import { foldD } from '../main/search'
import { extractLinks, findPage, resolveFromPage } from '../main/linkpaths'
import { docPath, slugName, type HkbDocs } from './hkbDocs'
import { Refused, bodyOf, createMirror, sha, wrongKey, type HkbApi } from './hkb'

type Handler = (...args: any[]) => unknown

const NOT_HERE = (what: string) => new Error(`Tài liệu HKB: ${what} làm trên HKB, Notes chưa hỗ trợ`)
const stem = (p: string) => p.slice(p.lastIndexOf('/') + 1).replace(/\.md$/, '')
const fold = (s: string) => foldD(s).normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()
/** A path under `HKB/` (the Tasks database's own handlers, `hkbTasks.ts`, answer first for theirs). */
const inDocs = (rel: unknown): rel is string => typeof rel === 'string' && rel.startsWith('HKB/')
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

/** Where `word` (folded) starts in `text`, as an index into `text` itself: folding can change the length (NFD). */
function foldedAt(text: string, word: string): number {
  let folded = ''
  const from: number[] = []
  for (let i = 0; i < text.length; ) {
    const ch = String.fromCodePoint(text.codePointAt(i)!)
    const f = fold(ch)
    for (let k = 0; k < f.length; k++) from.push(i)
    folded += f
    i += ch.length
  }
  const at = folded.indexOf(word)
  return at < 0 ? -1 : from[at]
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
    const at = foldedAt(d.body, words[0])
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
      if (inDocs(rel) || rel === 'HKB' || inDocs(toDir) || toDir === 'HKB') throw NOT_HERE('chuyển chỗ')
      return orig['files:move'](rel, toDir, ...rest)
    },
    // HKB folders come from its documents' paths: a folder made on disk there would hold nothing HKB knows
    'folders:create': (rel: unknown, ...rest: unknown[]) => {
      if (inDocs(rel)) throw NOT_HERE('tạo thư mục')
      return orig['folders:create'](rel, ...rest)
    },
    // export reads pages from disk, where HKB documents are not
    'export:run': (scope: unknown, ...rest: unknown[]) => {
      const rel = (scope as { rel?: unknown } | null)?.rel
      if (inDocs(rel) || rel === 'HKB') throw NOT_HERE('xuất')
      return orig['export:run'](scope, ...rest)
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
      if (dir.split('/').slice(0, -1).some((part) => part === '' || part === '.' || part === '..')) throw new Error(`Tên trang không hợp lệ: ${rel}`)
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
    'links:backlinks': async (page: string, extra: string[] = []) => {
      await docs.ready()
      // the workspace pages may link to HKB documents (and, from the tasks' handlers, task pages) too
      const disk = (await orig['links:backlinks'](page, [...hkbPages(), ...extra])) as { path: string; title: string }[]
      const all = [...(await orig['links:pages']() as string[]), ...hkbPages(), ...extra]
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
 * Before hant-notidian#86 the documents, and before #95 the tasks, were copied under `HKB/`. At the first start without
 * those copies, the whole folder leaves the workspace for the data folder (`hkb-old-<time>/`), so nothing shows twice
 * and nothing is lost:
 * - a document copy edited here that the old mirror had not sent yet goes to HKB, over the version it was based on,
 *   when HKB still holds that version;
 * - a task row edited here goes to HKB through one last round of the old task mirror; the rows as they were before
 *   that round are kept in `hkb-old-<time>/Tasks-truoc-vong-cuoi/` (a row HKB refuses gets HKB's values back);
 * - what HKB cannot take that way (HKB changed too, or refused it) and the old conflict copies are only in
 *   `hkb-old-<time>/`: nothing stays in view (the owner did not ask for those copies);
 * - when HKB cannot be reached nothing moves; the next start tries again.
 */
export interface Moved { to: string; pushed: string[]; kept: string[]; tasks: { pushed: number; conflicts: number } | null }
type MoveApi = HkbApi
/**
 * HKB itself said no to these documents, as kb_notes_api.py answers: 400 (a bad name or body, too large); on a save also
 * 404 and 403 with a reason (read-only). Not a wrong key (403 `Forbidden`), a wrong URL, a timeout, a busy or down HKB.
 */
const saidNo = (e: unknown, save: boolean) =>
  e instanceof Refused && e.byHkb && (e.status === 400 || e.status === 413 || (save && (e.status === 404 || (e.status === 403 && !wrongKey(e)))))
/** Document names HKB accepts (kb_notes_api.py): the old mirror sent nothing else. */
const HKB_NAME = /^(?:[A-Za-z0-9][A-Za-z0-9_-]*\/){0,3}[A-Za-z0-9][A-Za-z0-9._-]*\.md$/

const exists = (p: string) => fs.access(p).then(() => true, () => false)
/** Both folders hold the same files with the same bytes (false when either is missing). */
async function sameTree(a: string, b: string): Promise<boolean> {
  const list = async (dir: string, rel = ''): Promise<string[]> => {
    const out: string[] = []
    for (const e of await fs.readdir(join(dir, rel), { withFileTypes: true })) {
      const r = rel ? `${rel}/${e.name}` : e.name
      if (e.isDirectory()) out.push(...(await list(dir, r)))
      else out.push(r)
    }
    return out.sort()
  }
  try {
    const [x, y] = [await list(a), await list(b)]
    if (x.join('\n') !== y.join('\n')) return false
    for (const f of x) if (!(await fs.readFile(join(a, f))).equals(await fs.readFile(join(b, f)))) return false
    return true
  } catch {
    return false
  }
}

export async function moveOldCopies(workspace: string, dataDir: string, api: MoveApi, now = new Date()): Promise<Moved | null> {
  const from = join(workspace, 'HKB')
  const moving = await fs.readdir(from, { withFileTypes: true }).catch(() => [])
  if (!moving.length) {
    await fs.rm(from, { recursive: true, force: true }).catch(() => undefined) // an empty folder left over
    return null
  }
  const docEntries = moving.filter((e) => e.name !== 'Tasks' && e.name !== 'Xung đột')
  // the old mirror's record of each copy, set aside first: the last task round below rewrites the state without it
  const aside = join(dataDir, 'hkb-docs-state.json')
  const stateFile = join(dataDir, 'hkb-state.json')
  const readJson = (f: string) => fs.readFile(f, 'utf8').then((t) => JSON.parse(t) as unknown, () => null)
  let synced = (await readJson(aside)) as Record<string, { version: string; hash: string }> | null
  if (!synced) {
    synced = ((await readJson(stateFile)) as { docs?: Record<string, { version: string; hash: string }> } | null)?.docs ?? {}
    await fs.writeFile(`${aside}.tmp`, JSON.stringify(synced))
    await fs.rename(`${aside}.tmp`, aside) // whole or not at all: a torn file would lose the record
  }
  const files: string[] = [] // paths under HKB/
  const walk = async (rel: string) => {
    for (const e of await fs.readdir(join(from, rel), { withFileTypes: true })) {
      const r = rel ? `${rel}/${e.name}` : e.name
      if (e.isDirectory()) await walk(r)
      else if (e.isFile() && r.endsWith('.md')) files.push(r)
    }
  }
  for (const e of docEntries) {
    if (e.isDirectory()) await walk(e.name)
    else if (e.isFile() && e.name.endsWith('.md')) files.push(e.name)
  }
  const kept: string[] = []
  const pushed: string[] = []
  const edited: { path: string; body: string; base: string }[] = []
  for (const path of files) {
    // old conflict copies, and pages HKB never took (a name it does not accept: spaces, accents…)
    if (/-NOTIDIAN(-\d+)?\.md$/.test(path) || !HKB_NAME.test(path) || path.includes('..')) { kept.push(path); continue }
    const text = await fs.readFile(join(from, path), 'utf8')
    const st = synced[path]
    if (st && st.version && st.hash === sha(text)) continue // the copy as HKB sent it
    edited.push({ path, body: bodyOf(text), base: st?.version ?? '' })
  }
  let tasks: Moved['tasks'] = null
  const to = join(dataDir, `hkb-old-${now.toISOString().replace(/[-:]/g, '').slice(0, 15)}`)
  const aside2 = join(to, 'Tasks-truoc-vong-cuoi')
  try {
    const hkb = new Map<string, { body: string; version: string }>()
    const refused = new Set<string>()
    for (let i = 0; i < edited.length; i += 200) {
      const batch = edited.slice(i, i + 200).map((x) => x.path)
      // HKB answering "no" is an answer: those copies are kept aside; only no answer at all stops the move
      const got = await api.fetch(batch, []).catch((e) => { if (saidNo(e, false)) { batch.forEach((p) => refused.add(p)); return { docs: [] } } throw e })
      for (const d of got.docs) hkb.set(d.path, d)
    }
    for (const x of edited) {
      if (refused.has(x.path)) { kept.push(x.path); continue }
      const there = hkb.get(x.path)
      if (there && there.body === x.body) continue // HKB has this text already
      if (!there || !x.base || there.version !== x.base) { kept.push(x.path); continue }
      const r = await api.saveDoc(x.path, x.body, x.base).catch((e) => { if (saidNo(e, true)) return { conflict: true }; throw e })
      if (r.conflict) kept.push(x.path)
      else pushed.push(x.path)
    }
    // task rows edited here and not sent yet: the old mirror's own last round sends them (it knows their base).
    // The rows as they are now are kept aside first: a row HKB refuses gets HKB's values back in that round.
    // Only HKB saying no to a row lets the move go on; any other error stops it (the next start tries again).
    if (moving.some((e) => e.name === 'Tasks' && e.isDirectory())) {
      await fs.cp(join(from, 'Tasks'), aside2, { recursive: true, force: true }).catch(async (e: Error) => {
        await fs.rm(to, { recursive: true, force: true }).catch(() => undefined) // a part copy (disk full) helps nobody
        throw Object.assign(new Error(`không chép được các dòng task ra ${aside2}: ${e.message}`), { local: true })
      })
      const n = await createMirror(workspace, stateFile, api, {
        log: (m) => console.log(`[hkb] lần đồng bộ task cuối: ${m}`),
        fatal: (e) => !saidNo(e, true)
      }).sync()
      tasks = { pushed: n.pushed, conflicts: n.conflicts }
    }
  } catch (e) {
    const why = (e as { local?: boolean }).local ? (e as Error).message : `không hỏi được HKB (${(e as Error).message})`
    // the rows kept aside are dropped only when the workspace still holds them as they were: nothing is lost, and
    // failed starts do not pile up copies; otherwise they stay, and the log says where
    if (await sameTree(aside2, join(from, 'Tasks'))) await fs.rm(to, { recursive: true, force: true })
    else if (await exists(aside2)) console.error(`[hkb] các dòng task trước vòng đồng bộ cuối được giữ ở ${aside2}`)
    console.error(`[hkb] chưa chuyển bản sao HKB cũ: ${why}; lần khởi động sau thử lại`)
    return null
  }
  await fs.mkdir(to, { recursive: true })
  // the last round may have added conflict copies: move what is there now
  for (const e of await fs.readdir(from, { withFileTypes: true })) {
    const src = join(from, e.name)
    const dst = join(to, e.name)
    await fs.rename(src, dst).catch(async (err: NodeJS.ErrnoException) => {
      if (err.code !== 'EXDEV') throw err
      await fs.cp(src, dst, { recursive: true }) // another disk: copy, then remove
      await fs.rm(src, { recursive: true, force: true })
    })
  }
  await fs.rm(from, { recursive: true, force: true })
  // the mirror's record goes with its copies: nothing reads it any more
  await fs.rename(stateFile, join(to, 'hkb-state.json')).catch(() => undefined)
  await fs.rm(aside, { force: true })
  return { to, pushed, kept, tasks }
}
