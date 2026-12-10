import { promises as fs, constants as fsConstants } from 'fs'
import { join, dirname, basename, relative, resolve, isAbsolute } from 'path'
import { safeJoin, pageMeta, inAssets, holdsPages, ASSETS_ONLY } from './workspace'
import { checkName } from './pageOps'
import { cloudScan, type CloudScan } from './cloudfiles'

/** How the sidebar opens a file: a page in the editor, other text in the text editor, anything else with the system/browser viewer. */
export type FileKind = 'page' | 'text' | 'file'

export interface FileNode {
  name: string
  path: string // relative to workspace root, '/' separated
  isDir: boolean
  kind?: FileKind // files only
  icon?: string
  cloudOnly?: boolean
  /** Folders only; absent for a closed folder that was not read (see listTree's `open`). */
  children?: FileNode[]
}

/** Extensions read as plain text (anything else without one of these is sniffed when opened). */
const TEXT_EXT = /\.(md|markdown|txt|text|csv|tsv|json|jsonc|ya?ml|toml|ini|cfg|conf|log|xml|html?|css|scss|less|js|mjs|cjs|jsx|ts|tsx|py|rb|go|rs|java|kt|c|h|cpp|hpp|cs|php|sh|bash|zsh|ps1|bat|cmd|sql|tex|rst|org|env)$/i
/** Largest file the text editor opens. */
export const TEXT_MAX = 2 * 1024 * 1024

/** Only lowercase `.md` is a page, as everywhere else in the app (rename, links, search); `.MD` is plain text. */
export const isPage = (name: string) => name.endsWith('.md')

export function fileKind(name: string): FileKind {
  if (isPage(name)) return 'page'
  return TEXT_EXT.test(name) ? 'text' : 'file'
}

/**
 * Every folder and file of the workspace for the "Thư mục" section, not only pages. Hidden entries (".workspace",
 * ".git"…) and databases (shown in their own section) are left out.
 */
// each folder read gets its own scan of that folder only (OneDrive placeholders): a recursive one would list the whole
// workspace, closed folders of thousands of photos included, at every refresh
export async function listTree(root: string, dir = '', cloud: CloudScan = cloudScan(join(root, dir), false), open?: string[] | null): Promise<FileNode[]> {
  const shown = open ? new Set(open) : null
  const entries = await fs.readdir(dir ? safeJoin(root, dir) : root, { withFileTypes: true })
  const nodes: FileNode[] = []
  const names = new Set(entries.map((e) => e.name))
  for (const e of entries) {
    // hidden, or the app's atomic write in progress: name.<pid>.tmp next to the file it replaces
    if (e.name.startsWith('.') || (/\.\d+\.tmp$/.test(e.name) && names.has(e.name.replace(/\.\d+\.tmp$/, '')))) continue
    const rel = dir ? `${dir}/${e.name}` : e.name
    // a link to a file inside the workspace is listed as that file (as the page list did); a link to a folder is not
    // followed (it could lead back up and never end), nor is one that leads out of the workspace
    const linkedFile = e.isSymbolicLink() && await realInside(root, rel).then((f) => fs.stat(f)).then((s) => s.isFile(), () => false)
    if (e.isDirectory()) {
      if (await fs.access(join(root, rel, 'schema.json')).then(() => true, () => false)) continue
      // with `open`, only the folders the user opened are read: a closed folder of thousands of photos costs nothing.
      // One that cannot be read (no permission, a locked vault, gone mid-sync) shows empty, never fails the whole tree
      nodes.push({ name: e.name, path: rel, isDir: true, ...(!shown || shown.has(rel) ? { children: await listTree(root, rel, undefined, open).catch(() => []) } : {}) })
    } else if (e.isFile() || linkedFile) {
      const kind = fileKind(e.name)
      if (kind === 'page') nodes.push({ ...(await pageMeta(root, rel, e.name.replace(/\.md$/, ''), cloud)), path: rel, isDir: false, kind })
      else nodes.push({ name: e.name, path: rel, isDir: false, kind, ...((await cloud.isCloudOnly(join(root, rel))) ? { cloudOnly: true } : {}) })
    }
  }
  return nodes.sort((a, b) => Number(b.isDir) - Number(a.isDir) || a.name.localeCompare(b.name, 'vi'))
}

/**
 * A text file as read. `mtime` lets a save notice that the file changed on disk meanwhile (sync from another machine);
 * `bom` and `crlf` record how it was written, so a save gives back the same bytes (the editor shows plain `\n` text).
 */
export interface TextFile {
  text: string; mtime: number; bom: boolean; crlf: boolean
  /** Shown but not editable in the app (its bytes could not be written back as they are), with the reason. */
  readOnly?: string
}
/** How to write a text file back: the BOM and line endings it had. */
export interface TextFormat { bom?: boolean; crlf?: boolean }

/** Thrown when the file changed on disk since it was read; the save did not happen. */
export class ChangedOnDisk extends Error {
  constructor() { super('CHANGED_ON_DISK: tệp đã được sửa ở nơi khác (máy khác hoặc ứng dụng khác)') }
}

/**
 * The real file behind `rel` (links followed), which must lie inside the workspace: a link in a synced folder must not
 * reach a file outside it. Throws otherwise.
 */
export async function realInside(root: string, rel: string, linked = false): Promise<string> {
  const file = safeJoin(root, rel) // outside the workspace: refused first, as such
  const refuse = linked ? appDataRefused : hiddenRefused
  refuse(rel)
  const [real, top] = await Promise.all([fs.realpath(file), fs.realpath(root).catch(() => resolve(root))])
  const r = relative(top, real)
  if (!r || r.startsWith('..') || isAbsolute(r)) throw new Error('Đường dẫn nằm ngoài workspace')
  refuse(r) // a link to .workspace/… is as hidden as the path itself
  return real
}

/** What a page's link points at: a folder, a file, or nothing there (gone, outside the workspace, hidden). */
export async function entryKind(root: string, rel: string): Promise<'dir' | 'file' | null> {
  try {
    const st = await fs.stat(await realInside(root, rel, true))
    return st.isDirectory() ? 'dir' : 'file'
  } catch { return null }
}

/**
 * For a file a page links to (opened with the system's app, served by the web server): a hidden folder such as
 * .attachments/ (some wiki exports keep images there) is fine, but never the app's own .workspace, a .git folder, or a
 * hidden file (.env…).
 */
export function appDataRefused(rel: string): void {
  const parts = rel.split(/[\\/]/)
  if (parts.some((s) => /^\.(workspace|git)$/i.test(s)) || (parts[parts.length - 1] ?? '').startsWith('.')) throw new Error('Không dùng được tệp hoặc thư mục ẩn')
}

/** Hidden files and folders (.workspace with the app's config, history and trash; .git…) are never touched from the tree. */
function hiddenRefused(rel: string): void {
  // "." (as in ./assets/a.png, written by hand) is the folder itself; ".." is handled by safeJoin
  if (rel.split(/[\\/]/).some((s) => s.startsWith('.') && s !== '.')) throw new Error('Không dùng được tệp hoặc thư mục ẩn')
}

/** readText with `since`: the file still has that mtime. */
export interface Unchanged { unchanged: true; mtime: number }

const utf8 = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }) // keep the BOM in the text: it is noted and written back

/** The file as text, or null when it is not text (NUL bytes, not valid UTF-8) or is too large for the editor. */
export async function readText(root: string, rel: string): Promise<TextFile | null>
export async function readText(root: string, rel: string, since?: number | null): Promise<TextFile | Unchanged | null>
export async function readText(root: string, rel: string, since?: number | null): Promise<TextFile | Unchanged | null> {
  const file = await realInside(root, rel)
  const st = await fs.stat(file)
  if (!st.isFile() || st.size > TEXT_MAX) return null
  // a look for changes (every few seconds, on the web too): the text is not sent again while the file is as it was
  if (typeof since === 'number' && st.mtimeMs === since) return { unchanged: true, mtime: st.mtimeMs }
  const buf = await fs.readFile(file)
  if (buf.includes(0)) return null
  try {
    let text = utf8.decode(buf)
    const bom = text.startsWith('\uFEFF')
    if (bom) text = text.slice(1)
    // the editor gives back plain \n lines: only a file with one kind of line ending can be written back unchanged
    const crlfs = text.match(/\r\n/g)?.length ?? 0
    const lfs = (text.match(/\n/g)?.length ?? 0) - crlfs
    const crs = (text.match(/\r/g)?.length ?? 0) - crlfs
    const crlf = crlfs > 0 && lfs === 0 && crs === 0
    const mixed = crs > 0 || (crlfs > 0 && lfs > 0)
    // a file that cannot be written (read-only attribute on Windows, no permission) is shown, not edited
    const writable = await fs.access(file, fsConstants.W_OK).then(() => true, () => false)
    return {
      text: text.replace(/\r\n?/g, '\n'), mtime: st.mtimeMs, bom, crlf,
      ...(!writable ? { readOnly: 'Tệp chỉ đọc: chỉ xem trong app.' } : mixed ? { readOnly: 'Tệp có kiểu xuống dòng lẫn lộn (CRLF/LF/CR): chỉ xem trong app, sửa bằng ứng dụng khác để giữ nguyên tệp.' } : {})
    }
  } catch {
    return null // not UTF-8: saving it as text would replace the bytes it holds
  }
}

/**
 * Save a text file (atomic: temp file then rename) and return its new mtime. With `base` (the mtime it had
 * when read), a file changed on disk since is not overwritten unless `force`. Pages go through writePage, which keeps
 * their frontmatter.
 */
export async function writeText(root: string, rel: string, text: string, base?: number | null, force?: boolean | null, format?: TextFormat | null): Promise<number> {
  format ??= {}
  if (isPage(rel)) throw new Error('Trang được lưu bằng trình soạn trang')
  const target = await realInside(root, rel) // a link inside the workspace is written through, and stays a link
  const st = await fs.stat(target)
  if (!st.isFile()) throw new Error('Không phải tệp')
  // over HTTP an omitted base arrives as null (JSON): only a number is a version to compare with
  if (typeof base === 'number' && !force && st.mtimeMs !== base) throw new ChangedOnDisk()
  let out = format.crlf ? text.replace(/\r?\n/g, '\r\n') : text
  if (format.bom && !out.startsWith('\uFEFF')) out = '\uFEFF' + out
  const tmp = `${target}.${process.pid}.tmp`
  try {
    await fs.writeFile(tmp, out, { encoding: 'utf8', mode: st.mode & 0o7777 })
    await fs.chmod(tmp, st.mode & 0o7777) // the umask must not take away what the file had (an executable script stays one)
    await fs.rename(tmp, target)
  } catch (e) {
    await fs.rm(tmp, { force: true }).catch(() => undefined) // no hidden temp file left to sync
    throw e
  }
  return (await fs.stat(target)).mtimeMs
}

/** A new empty file (any extension); a name without extension becomes a page via createPage, not here. */
export async function createFile(root: string, rel: string): Promise<string> {
  const parts = rel.split('/')
  const name = checkName(parts.pop() ?? '')
  const to = [...parts, name].filter(Boolean).join('/')
  hiddenRefused(to)
  const full = safeJoin(root, to)
  if (await fs.access(full).then(() => true, () => false)) throw new Error('Đã có tệp hoặc thư mục cùng tên')
  await fs.mkdir(dirname(full), { recursive: true })
  await fs.writeFile(full, '', { flag: 'wx' })
  return to
}

/**
 * Move a file or folder into the folder `toDir` ('' = workspace root); returns its new path. Refuses a folder dropped
 * into itself or one of its subfolders, a database folder as target, and a name already taken there.
 */
export async function moveEntry(root: string, rel: string, toDir: string): Promise<string> {
  const clean = (p: string) => p.replace(/\\/g, '/').replace(/^\/+|\/+$/g, '')
  const from = clean(rel)
  const dest = clean(toDir)
  if (!from) throw new Error('Không di chuyển được thư mục gốc')
  const src = safeJoin(root, from)
  await realInside(root, from) // the source too: a link inside the workspace must not move a file from outside it
  if (dest === from || dest.startsWith(`${from}/`)) throw new Error('Không thể chuyển thư mục vào chính nó hoặc thư mục con của nó')
  const destAbs = dest ? safeJoin(root, dest) : root
  if (dest) await realInside(root, dest).catch(() => { throw new Error('Thư mục đích không tồn tại hoặc nằm ngoài workspace') })
  const st = await fs.stat(destAbs).catch(() => null)
  if (!st?.isDirectory()) throw new Error('Thư mục đích không tồn tại')
  if (await fs.access(join(destAbs, 'schema.json')).then(() => true, () => false)) throw new Error('Không chuyển được vào thư mục của database')
  const name = basename(src)
  const to = dest ? `${dest}/${name}` : name
  if (to === from) return from
  if (inAssets(to) && !inAssets(from) && await holdsPages(root, from)) throw new Error(ASSETS_ONLY) // within assets: as it was
  if (await fs.access(safeJoin(root, to)).then(() => true, () => false)) throw new Error(`Đã có “${name}” trong thư mục đích`)
  await fs.rename(src, safeJoin(root, to))
  return to
}

/** "Tên (2).md", "Tên (3).md"… — the first name not taken in `dirAbs`. */
async function freeName(dirAbs: string, name: string): Promise<string> {
  const taken = (n: string) => fs.access(join(dirAbs, n)).then(() => true, () => false)
  if (!(await taken(name))) return name
  const dot = name.lastIndexOf('.')
  const [stem, ext] = dot > 0 ? [name.slice(0, dot), name.slice(dot)] : [name, '']
  for (let i = 2; ; i++) {
    const n = `${stem} (${i})${ext}`
    if (!(await taken(n))) return n
  }
}

/**
 * Copy a file or folder into the folder `toDir` ('' = workspace root); returns the copy's path. A name already taken
 * there gets " (2)", " (3)"… (nothing is overwritten), so copying into the same folder makes a duplicate. Refuses a
 * folder copied into itself or one of its subfolders, and a database folder as target.
 */
export async function copyEntry(root: string, rel: string, toDir: string): Promise<string> {
  const clean = (p: string) => p.replace(/\\/g, '/').replace(/^\/+|\/+$/g, '')
  const from = clean(rel)
  const dest = clean(toDir)
  if (!from) throw new Error('Không sao chép được thư mục gốc')
  const src = safeJoin(root, from)
  await realInside(root, from)
  hiddenRefused(from)
  if (dest === from || dest.startsWith(`${from}/`)) throw new Error('Không thể sao chép thư mục vào chính nó hoặc thư mục con của nó')
  const destAbs = dest ? safeJoin(root, dest) : root
  if (dest) await realInside(root, dest).catch(() => { throw new Error('Thư mục đích không tồn tại hoặc nằm ngoài workspace') })
  const st = await fs.stat(destAbs).catch(() => null)
  if (!st?.isDirectory()) throw new Error('Thư mục đích không tồn tại')
  if (await fs.access(join(destAbs, 'schema.json')).then(() => true, () => false)) throw new Error('Không sao chép được vào thư mục của database')
  const name = await freeName(destAbs, basename(src))
  const to = dest ? `${dest}/${name}` : name
  if (inAssets(to) && !inAssets(from) && await holdsPages(root, from)) throw new Error(ASSETS_ONLY)
  // links are copied as links, never followed out of the workspace
  await fs.cp(src, safeJoin(root, to), { recursive: true, errorOnExist: true, force: false, verbatimSymlinks: true })
  return to
}
