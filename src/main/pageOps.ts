import { promises as fs } from 'fs'
import { join, dirname, basename } from 'path'
import matter from 'gray-matter'
import { safeJoin, inAssets, holdsPages, ASSETS_ONLY } from './workspace'
import { listDatabases } from './databases'
import { findPage, relFromPage, resolveFromPage } from './linkpaths'
import { cloudScan } from './cloudfiles'
import { asList, normalizeFile } from './proptypes'

/** Characters Windows refuses in a file name, plus control characters. */
const BAD_NAME = /[\\/:*?"<>|\x00-\x1f]/

export function checkName(name: string): string {
  const n = name.trim()
  if (!n) throw new Error('Tên không được để trống')
  if (BAD_NAME.test(n) || n.startsWith('.') || /[. ]$/.test(n)) throw new Error('Tên có ký tự không dùng được trong tên file')
  return n
}

const exists = (p: string) => fs.access(p).then(() => true, () => false)

/** An icon is one short emoji or symbol; empty removes it. */
export function checkIcon(icon: string): string {
  const v = icon.trim()
  if ([...v].length > 8) throw new Error('Icon quá dài')
  return v
}

/** Rename a page (.md) or a folder in place; returns the new relative path. */
export async function renameEntry(root: string, rel: string, name: string): Promise<string> {
  const from = safeJoin(root, rel)
  const isDir = (await fs.stat(from)).isDirectory()
  const isPage = !isDir && rel.endsWith('.md')
  // a page keeps .md whatever is typed; a folder never ends in .md (it would pass for a page); any other file takes the
  // name exactly as typed, extension included
  // (typed without one, a file keeps its extension: "ảnh mới" for ảnh.png is ảnh mới.png, still an image)
  // an extension looks like one: up to 15 letters or digits, at least one a letter ("v1.2" ends in no extension, .7z and
  // .properties do); .tar.gz and the like count as one
  const EXT = /(\.tar)?\.(?=[A-Za-z0-9]*[A-Za-z])[A-Za-z0-9]{1,15}$/
  const ext = EXT.exec(basename(rel))?.[0] ?? ''
  const typed = isPage || isDir || EXT.test(name) ? name : name + ext
  const next = isPage ? checkName(name.replace(/\.md$/i, '')) + '.md' : isDir ? checkName(name.replace(/\.md$/i, '')) : checkName(typed)
  const parent = dirname(rel) === '.' ? '' : dirname(rel).replace(/\\/g, '/')
  const to = parent ? `${parent}/${next}` : next
  if (to === rel) return rel
  // a page lists, links, databases and search skip "assets" folders: nothing that holds pages goes there
  // (what already sits there keeps working: a page .md there is renamed as before, an attached README.MD is no page)
  if (inAssets(to) && (isDir ? !inAssets(rel) && await holdsPages(root, rel) : to.endsWith('.md') && !rel.endsWith('.md'))) throw new Error(ASSETS_ONLY)
  const target = safeJoin(root, to)
  // a case-only rename on Windows finds the same file there; a different file must never be overwritten
  if (await exists(target)) {
    const [a, b] = await Promise.all([fs.stat(from, { bigint: true }), fs.stat(target, { bigint: true })])
    if (a.ino !== b.ino || a.dev !== b.dev) throw new Error('Đã có trang hoặc thư mục cùng tên')
  }
  await fs.rename(from, target)
  return to
}

/** Copy a page next to itself as "Name (bản sao).md", "Name (bản sao 2).md"…; the copy gets no page id. */
export async function duplicatePage(root: string, rel: string): Promise<string> {
  const raw = await fs.readFile(safeJoin(root, rel), 'utf8')
  const parsed = matter(raw)
  delete parsed.data['id'] // comments belong to the original
  const parent = dirname(rel) === '.' ? '' : dirname(rel).replace(/\\/g, '/')
  const base = basename(rel, '.md')
  let n = 1
  let to = ''
  do {
    const name = `${base} (bản sao${n > 1 ? ` ${n}` : ''}).md`
    to = parent ? `${parent}/${name}` : name
    n++
  } while (await exists(safeJoin(root, to)))
  await fs.writeFile(safeJoin(root, to), Object.keys(parsed.data).length ? matter.stringify(parsed.content, parsed.data) : parsed.content, 'utf8')
  return to
}

/** Set or clear the icon of a page (frontmatter `icon`). */
export async function setPageIcon(root: string, rel: string, icon: string): Promise<void> {
  const file = safeJoin(root, rel)
  const parsed = matter(await fs.readFile(file, 'utf8'))
  const v = checkIcon(icon)
  if (v) parsed.data['icon'] = v
  else delete parsed.data['icon']
  const text = Object.keys(parsed.data).length ? matter.stringify(parsed.content, parsed.data) : parsed.content
  const tmp = `${file}.${process.pid}.tmp`
  await fs.writeFile(tmp, text, 'utf8')
  await fs.rename(tmp, file)
}

/** Set or clear the icon of a database (schema.json `icon`). */
export async function setDatabaseIcon(root: string, rel: string, icon: string): Promise<void> {
  const file = join(safeJoin(root, rel), 'schema.json')
  const schema = JSON.parse(await fs.readFile(file, 'utf8'))
  const v = checkIcon(icon)
  if (v) schema.icon = v
  else delete schema.icon
  const tmp = `${file}.${process.pid}.tmp`
  await fs.writeFile(tmp, JSON.stringify(schema, null, 2) + '\n', 'utf8')
  await fs.rename(tmp, file)
}

/** Rename a database: its folder and the name in schema.json. Returns the new folder path. */
export async function renameDatabase(root: string, rel: string, name: string): Promise<string> {
  const n = checkName(name)
  const to = await renameEntry(root, rel, n)
  const file = join(safeJoin(root, to), 'schema.json')
  const schema = JSON.parse(await fs.readFile(file, 'utf8'))
  schema.name = n
  await fs.writeFile(file, JSON.stringify(schema, null, 2) + '\n', 'utf8')
  return to
}

/** Databases with their icon, for the sidebar. */
export async function listDatabasesWithIcons(root: string): Promise<{ path: string; name: string; icon?: string }[]> {
  const out: { path: string; name: string; icon?: string }[] = []
  for (const d of await listDatabases(root)) {
    // only schema.json: reading every row just for the sidebar would be slow on big databases
    const icon = await fs.readFile(join(safeJoin(root, d.path), 'schema.json'), 'utf8').then((t) => JSON.parse(t).icon as unknown).catch(() => undefined) // a damaged schema: list it without an icon
    out.push(typeof icon === 'string' && icon ? { ...d, icon } : d)
  }
  return out
}

/** New folder `name` inside `parent` ('' = workspace root); never reuses an existing one. */
export async function createFolder(root: string, rel: string): Promise<string> {
  const parts = rel.split('/')
  const name = checkName(parts.pop() ?? '')
  const to = [...parts, name].filter(Boolean).join('/')
  const full = safeJoin(root, to)
  if (await exists(full)) throw new Error('Đã có trang hoặc thư mục cùng tên')
  await fs.mkdir(full)
  return to
}

/** Every .md file in the workspace, database rows included; hidden folders and the trash are skipped. */
async function allMarkdown(root: string, dir = ''): Promise<string[]> {
  const out: string[] = []
  for (const e of await fs.readdir(dir ? safeJoin(root, dir) : root, { withFileTypes: true }).catch(() => [])) {
    if (e.name.startsWith('.')) continue
    const rel = dir ? `${dir}/${e.name}` : e.name
    if (e.isDirectory()) out.push(...(await allMarkdown(root, rel)))
    else if (e.name.toLowerCase().endsWith('.md')) out.push(rel)
  }
  return out
}

/** Apply `fn` to the text outside fenced code blocks and `inline code`: those are examples, not links. */
export function outsideCode(text: string, fn: (part: string) => string): string {
  const code = /(^|\n)[ ]{0,3}(`{3,}|~{3,})[^\n]*\n[\s\S]*?(?:\n[ ]{0,3}\2[^\n]*(?=\n|$)|$)|(`+)[^`]*?\3/g
  const saved: string[] = []
  // code becomes a placeholder, so a link whose label holds `code` still reaches `fn` in one piece
  const masked = text.replace(code, (m) => `\u0000${saved.push(m) - 1}\u0000`)
  return fn(masked).replace(/\u0000(\d+)\u0000/g, (_, i: string) => saved[Number(i)])
}

/**
 * After `from` (a page, folder or database folder) was renamed to `to`, point every
 * [[wiki]] and [text](href) link that meant it, or anything inside it, at the new path.
 * `write` saves a changed file; returns the files changed.
 * Cloud-only files (OneDrive Files On-Demand) are not downloaded for this: their links keep the old
 * path, and `skipped` receives them.
 */
export async function rewriteLinks(root: string, from: string, to: string, write: (rel: string, text: string) => Promise<void> = async (rel, text) => fs.writeFile(safeJoin(root, rel), text, 'utf8'), skipped: string[] = []): Promise<string[]> {
  const { now, pagesNow, back } = await linkContext(root, from, to)
  const changed: string[] = []
  const cloud = cloudScan(root)
  const inside = (p: string) => p === to || p.startsWith(`${to}/`)
  for (const p of now) {
    // a page that was itself moved is read even when cloud-only: the user moved it, and its own relative links
    // would otherwise point at the wrong place from its new folder
    if (!inside(p) && await cloud.isCloudOnly(safeJoin(root, p))) { skipped.push(p); continue }
    // one file that cannot be read or written (read-only, busy) must not fail the rename/move, which already happened
    try {
      const text = await fs.readFile(safeJoin(root, p), 'utf8')
      const next = relinkText(text, p, back(p), from, to, pagesNow)
      if (next !== text) { await write(p, next); changed.push(p) }
    } catch { skipped.push(p) }
  }
  return changed
}

/** The workspace's Markdown files after a rename, the pages among them, and how to map a path back to before it. */
async function linkContext(root: string, from: string, to: string) {
  const back = (p: string) => (p === to || p.startsWith(`${to}/`) ? from + p.slice(to.length) : p)
  const now = await allMarkdown(root)
  // [[wiki]] links resolve among pages only, as in the editor: database rows are not candidates
  const dirs = [...new Set(now.map((f) => (f.includes('/') ? f.slice(0, f.lastIndexOf('/')) : '')))]
  const dbDirs = new Set((await Promise.all(dirs.map(async (d) => ((await exists(join(d ? safeJoin(root, d) : root, 'schema.json'))) ? d : null)))).filter((d): d is string => d !== null))
  const pagesNow = now.filter((f) => !dbDirs.has(f.includes('/') ? f.slice(0, f.lastIndexOf('/')) : ''))
  return { now, pagesNow, back }
}

/**
 * Text the editor still holds from before a rename (an edit typed while it ran): give it the same
 * link rewrite the files on disk got, so saving it does not bring the old links back.
 */
export async function relinkPending(root: string, from: string, to: string, page: string, text: string): Promise<string> {
  const { pagesNow, back } = await linkContext(root, from, to)
  return relinkText(text, page, back(page), from, to, pagesNow)
}

/** One file's text with links to `from` (and anything inside it) pointed at `to`; `p` is its path now, `old` before the rename. */
export function relinkText(text: string, p: string, old: string, from: string, to: string, pagesNow: string[]): string {
  const moved = (x: string) => x === from || x.startsWith(`${from}/`)
  const remap = (x: string) => to + x.slice(from.length)
  const back = (x: string) => (x === to || x.startsWith(`${to}/`) ? from + x.slice(to.length) : x)
  const before = pagesNow.map(back)
  {
    // frontmatter is YAML: left exactly as written, only the Markdown body is rewritten
    const fm = /^---\r?\n[\s\S]*?\r?\n---[ \t]*(?:\r?\n|$)/.exec(text)?.[0] ?? ''
    return fm + outsideCode(text.slice(fm.length), (part) => part
      .replace(/\[\[([^\]\n|]+)((?:\|[^\]\n]*)?)\]\]/g, (all, target: string, alias: string) => {
        const hit = findPage(target, before, old)
        if (!hit) return all
        if (!moved(hit)) {
          // the renamed page may now be a nearer match for this link: name its own target in full
          return findPage(target, pagesNow, p) === hit ? all : `[[${hit.replace(/\.md$/i, '')}${alias}]]`
        }
        const full = remap(hit)
        const np = full.replace(/\.md$/i, '')
        const short = np.split('/').pop()!
        // keep the short form only while it still finds the same page
        return `[[${!target.includes('/') && findPage(short, pagesNow, p) === full ? short : np}${alias}]]`
      })
      // images too: they move with a renamed folder
      // an optional link title ("…", '…' or (…)) is kept as written
      // the destination may hold backslash-escaped characters such as a\(1\).png
      .replace(/(!?\[[^\]\n]*\]\()(<[^<>\n]+>|(?:\\.|[^()\s\\<]|\((?:\\.|[^()\s\\])*\))(?:\\.|[^()\s\\]|\((?:\\.|[^()\s\\])*\))*)((?:[ \t]+(?:"[^"\n]*"|'[^'\n]*'|\([^)\n]*\)))?[ \t]*)\)/g, (all, head: string, raw: string, title: string) => {
        const dest = fix(raw)
        return dest === null ? all : `${head}${dest}${title})`
      })
      // reference definitions: [id]: dest "title", the whole line; never a footnote [^1]: … or prose such as [x]: a b.
      // Only a line that starts a block (a definition cannot break into a paragraph) and whose label the page uses as
      // [text][id], [id][] or [id]: a note such as "[Hạn]: 12/05/2026" that nothing refers to is not a link
      .replace(/^( {0,3}\[(?!\^)([^\]\n]+)\]:[ \t]*)(<[^<>\n]+>|\S+)(?=(?:[ \t]+(?:"[^"\n]*"|'[^'\n]*'|\([^)\n]*\)))?[ \t]*$)/gm, (all, head: string, label: string, raw: string, at: number, whole: string) => {
        if (!startsBlock(whole, at) || !usesLabel(whole, label)) return all
        const dest = fix(raw)
        return dest === null ? all : `${head}${dest}`
      }))
  }

  /** The line at `at` starts a block: first line, or after a blank line, a heading or another definition. */
  function startsBlock(whole: string, at: number): boolean {
    if (at === 0) return true
    const before = whole.slice(0, at - 1)
    const prev = before.slice(before.lastIndexOf('\n') + 1)
    return prev.trim() === '' || /^ {0,3}#/.test(prev) || /^ {0,3}\[[^\]\n]+\]:/.test(prev)
  }
  /** The page refers to this definition: [text][label], [label][] or [label] (labels match ignoring case). */
  function usesLabel(whole: string, label: string): boolean {
    const want = label.trim().toLowerCase()
    for (const m of whole.matchAll(/\]\[([^\]\n]+)\]|\[([^\]\n]+)\](?:\[\])?(?![:(\[])/g)) if ((m[1] ?? m[2]).trim().toLowerCase() === want) return true
    return false
  }

  /** A link destination as written (escaped, or in <angle brackets>) pointed from `p`; null keeps it as written. */
  function fix(raw: string): string | null {
    const angle = raw.startsWith('<')
    // only ASCII punctuation is escaped in Markdown; a backslash left over (a Windows path such as assets\img.png)
    // is not a link this rewrite understands: kept exactly as written
    const href = angle ? raw.slice(1, -1) : raw.replace(/\\([!-/:-@[-`{-~])/g, '$1')
    if (href.includes('\\')) return null
    const target = resolveFromPage(old, href)
    if (target === null) return null
    const hash = /[?#]/.test(href) ? href.slice(href.search(/[?#]/)) : '' // ?query and #heading kept as written
    // where the link must reach now: the target's new path when it moved too (a renamed folder), else where it is.
    // A link that already reaches it from the page's place now is left exactly as written (no re-encoding, ./ kept):
    // a page moved together with what it links to keeps its bytes
    const now = moved(target) ? remap(target) : target
    if (resolveFromPage(p, href) === now) return null
    const dest = `${relFromPage(p, now)}${hash}`
    return angle ? `<${dest}>` : dest.replace(/[()]/g, (c) => `\\${c}`)
  }
}

/**
 * Database values that name a path from the workspace root, after `from` was moved or renamed to `to`: "files" cells
 * in rows (frontmatter, which link rewriting leaves alone) and the database a relation column points to. Returns the
 * files it changed.
 */
export async function relinkProps(root: string, from: string, to: string, write: (rel: string, text: string) => Promise<void> = async (rel, text) => fs.writeFile(safeJoin(root, rel), text, 'utf8'), skipped: string[] = []): Promise<string[]> {
  // a cell written by hand as ./assets/a.png or assets\a.png names the same file, as the app reads it
  const norm = (x: string) => { try { return normalizeFile(x) } catch { return x } }
  const under = (x: unknown): x is string => typeof x === 'string' && (norm(x) === from || norm(x).startsWith(`${from}/`))
  const remap = (x: string) => to + norm(x).slice(from.length)
  const changed: string[] = []
  const cloud = cloudScan(root)
  for (const db of await listDatabases(root).catch(() => [])) {
    const schemaRel = `${db.path}/schema.json`
    let schema: { columns?: { id: string; type: string; relation?: { database?: string } }[] }
    try { schema = JSON.parse(await fs.readFile(safeJoin(root, schemaRel), 'utf8')) } catch { continue }
    const cols = schema.columns ?? []
    let schemaChanged = false
    for (const c of cols) if (c.type === 'relation' && c.relation && under(c.relation.database)) { c.relation.database = remap(c.relation.database); schemaChanged = true }
    if (schemaChanged) { await write(schemaRel, JSON.stringify(schema, null, 2) + '\n'); changed.push(schemaRel) }
    const fileCols = cols.filter((c) => c.type === 'files').map((c) => c.id)
    if (!fileCols.length) continue
    for (const e of await fs.readdir(safeJoin(root, db.path), { withFileTypes: true }).catch(() => [])) {
      if (!e.isFile() || !e.name.endsWith('.md')) continue
      const rowRel = `${db.path}/${e.name}`
      // a cloud-only row (OneDrive Files On-Demand) is not read: that would download it, as rewriteLinks avoids too;
      // a row that was itself moved is, as in rewriteLinks
      if (!(rowRel === to || rowRel.startsWith(`${to}/`)) && await cloud.isCloudOnly(safeJoin(root, rowRel))) { skipped.push(rowRel); continue }
      const raw = await fs.readFile(safeJoin(root, rowRel), 'utf8').catch(() => null)
      if (raw === null || !raw.startsWith('---')) continue
      const parsed = matter(raw, {}) // options: a fresh object, not gray-matter's cache shared by every equal text
      let rowChanged = false
      for (const id of fileCols) {
        const v = parsed.data[id]
        if (Array.isArray(v) && v.some(under)) { parsed.data[id] = v.map((x) => (under(x) ? remap(x) : x)); rowChanged = true }
        else if (typeof v === 'string' && v.includes(',')) {
          // "a.png, b.png": the comma-separated form the app also accepts; each item is a path of its own
          const items = asList(v)
          if (items.some(under)) { parsed.data[id] = items.map((x) => (under(x) ? remap(x) : x)); rowChanged = true }
        } else if (under(v)) { parsed.data[id] = remap(v); rowChanged = true }
      }
      if (rowChanged) { await write(rowRel, matter.stringify(parsed.content, parsed.data)); changed.push(rowRel) }
    }
  }
  return changed
}

/** The page's title: its first line when that is a "# heading", Markdown escapes removed. */
export function titleOf(body: string): string | null {
  const first = body.split(/\r?\n/).find((l) => l.trim() !== '')
  const m = first ? /^ {0,3}#[ \t]+(.+?)(?:[ \t]+#+)?[ \t]*$/.exec(first) : null
  return m ? m[1].replace(/\\([\\`*_{}[\]()#+\-.!|<>~])/g, '$1').trim() || null : null
}

/** A file name Windows accepts for a title: bad characters become "-", no trailing dot/space, at most 120 characters. */
export function fileNameFor(title: string): string | null {
  const n = title.replace(/[\\/:*?"<>|\x00-\x1f]/g, '-').replace(/\s+/g, ' ').trim().slice(0, 120).replace(/[. ]+$/, '').replace(/^\.+/, '')
  return n || null
}

/**
 * Keep a page's file name in step with its title, as Notion does. Rows of a database keep the
 * database's naming; id-named pages ("page-…") keep their file and get the title in the frontmatter.
 * Returns the page's path afterwards (unchanged when there is nothing to do or the name is taken).
 */
export async function syncTitle(root: string, rel: string): Promise<{ path: string; renamed: boolean; taken?: boolean }> {
  const dir = rel.includes('/') ? rel.slice(0, rel.lastIndexOf('/')) : ''
  if (await exists(join(dir ? safeJoin(root, dir) : root, 'schema.json'))) return { path: rel, renamed: false }
  const raw = await fs.readFile(safeJoin(root, rel), 'utf8')
  const parsed = matter(raw)
  const title = titleOf(parsed.content)
  if (!title) return { path: rel, renamed: false }
  const stem = basename(rel, '.md')
  if (/^page-[a-z0-9]+$/.test(stem)) {
    if (parsed.data['title'] === title) return { path: rel, renamed: false }
    parsed.data['title'] = title
    await fs.writeFile(safeJoin(root, rel), matter.stringify(parsed.content, parsed.data), 'utf8')
    return { path: rel, renamed: false }
  }
  const name = fileNameFor(title)
  if (!name || name === stem) return { path: rel, renamed: false }
  try {
    return { path: await renameEntry(root, rel, name), renamed: true }
  } catch {
    return { path: rel, renamed: false, taken: true } // another page has that name: keep this one's file
  }
}
