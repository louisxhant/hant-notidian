import { createHash } from 'crypto'
import { keepRowCreatedTime } from './rowtimes'
import { mkdirSync } from 'fs'
import { promises as fsp } from 'fs'
import { join, dirname, basename } from 'path'
import { readKeymap, writeKeymap } from './keymapStore'
import { readConfig, writeConfig, normalizeConfig, exportWorkspace, importFolder, type WorkspaceConfig } from './config'
import { listThreads, addThread, reply, setResolved } from './comments'
import { SearchIndex, typeHits } from './search'
import { snapshotBefore, listVersions, readVersion, restoreVersion, moveHistory } from './history'
import { syncStatus, oneDriveInfo } from './syncstatus'
import { startSyncWatch, type SyncWatch } from './syncwatch'
import { saveAttachment, allPages, backlinks } from './attachments'
import { renameEntry, duplicatePage, setPageIcon, setDatabaseIcon, renameDatabase, listDatabasesWithIcons, createFolder, rewriteLinks, relinkPending, syncTitle, relinkProps } from './pageOps'
import { addRecent, loadRecent, existingOnly, removeRecent } from './recent'
import { copyWorkspace, createWorkspace, oneDriveFolders } from './workspaceops'
import { moveToTrash, listTrash, restore, purge, purgeExpired } from './trash'
import { journalPath } from './journal'
import { safeJoin, listPages, readPage, writePage, createPage, readRaw } from './workspace'
import { listTree, readText, writeText, createFile, moveEntry, copyEntry, entryKind, realInside, type TextFormat } from './files'
import { listDatabases, createDatabase, readDatabase, addRow, updateCell, pressButton, deleteRow, updateSchema, updateSettings, renameColumnKey, deleteDatabase, type Schema, type Column } from './databases'
import { toCsv, createDatabaseFromCsv, importCsvRows, validateRows, listRowTemplates, saveRowTemplate, deleteRowTemplate } from './dbtools'
import { createSnapshot, snapshotIfDue, listSnapshots, restoreSnapshot } from './snapshot'
import { buildExport, collectPages, buildHtml, scopeLabel, type Scope, type ExportFormat } from './exporter'
import { importNotionZip, importObsidianVault, type ImportResult } from './importer'
import { xlsxToCsv } from './xlsx'
import { listConflicts, resolveConflict, type Conflict, type Resolution } from './conflicts'

/** A file filter for the open dialog. */
export interface Filter { name: string; extensions: string[] }

/**
 * What differs between the desktop app (Electron) and the web server: dialogs, the file manager, where
 * local data lives, who is writing, and how events reach the page.
 */
export interface Host {
  /** Machine-local data (search index, snapshots, recent list); never inside the workspace. */
  dataDir: string
  /** Name written on comments. */
  who(): string
  /** Push an event (`sync:event`, `import:progress`) to the open page(s). */
  emit(channel: string, payload: unknown): void
  /** Ask for a file to read; null when cancelled. Returns a local path. */
  pickFile(title: string, filters: Filter[]): Promise<string | null>
  /** Ask for a folder; null when cancelled. */
  pickFolder(title: string): Promise<string | null>
  /** Hand a file to the user (save dialog or download). Returns what to show as its location; null when cancelled. */
  saveFile(defaultName: string, data: Buffer | string, filters?: Filter[]): Promise<string | null>
  /** Open a file or folder with the system's app. */
  openPath(abs: string): Promise<unknown>
  /** Show a file in the system's file manager. */
  showItem(abs: string): unknown
  /** Open an http(s) link in the browser. */
  openExternal(url: string): Promise<unknown>
  /** Print HTML to a PDF; absent where that is not possible (the export is then an .html to print). */
  htmlToPdf?(html: string): Promise<Buffer>
  /**
   * When set, the workspace is fixed (web server): switching, creating or moving workspaces is refused.
   */
  fixedWorkspace?: boolean
  /** A workspace was just opened (desktop: an HKB workspace shows its HKB, any other takes it away). */
  opened?(ws: string): Promise<void>
}

export type Handler = (...args: any[]) => unknown
export interface Core {
  handlers: Record<string, Handler>
  /** Open a workspace (records it in the recent list). */
  open(ws: string, opts?: { remember?: boolean }): Promise<void>
  /** Reopen the most recently used workspace that still exists. */
  openLast(): Promise<string | null>
  root(): string | null
  close(): void
}

/**
 * What the desktop app hands to the system's app: documents, images, audio/video, archives, plain text. Anything else
 * (programs, scripts, macro-capable documents such as .docm or the old .doc/.xls/.ppt and .rtf, disk images, shortcuts, files without an extension…) is refused: a synced
 * workspace can bring files in from another machine, and they carry no Mark-of-the-Web, so Windows would not warn.
 */
export const OPENABLE = /\.(png|jpe?g|gif|webp|bmp|ico|heic|avif|tiff?|svg|pdf|epub|txt|csv|tsv|md|json|log|ya?ml|xml|docx|xlsx|pptx|odt|ods|odp|mp3|wav|ogg|oga|m4a|flac|aac|opus|mp4|m4v|webm|mov|mkv|avi|zip|7z|rar|gz|tar)$/i

/** shell.openPath answers with an error message instead of failing: make it fail, so the page can say so. */
function failed(r: unknown): string {
  if (typeof r === 'string' && r) throw new Error(`Không mở được: ${r}`)
  return ''
}

/** The workspace operations behind the page's `window.api`, shared by the Electron app and the web server. */
export function createCore(host: Host): Core {
  let root: string | null = null
  let index: SearchIndex | null = null
  let watch: SyncWatch | null = null
  const ownWrite = <T>(rel: string, write: () => Promise<T>): Promise<T> => (watch ? watch.ownWrite(rel, write) : write())
  const recentFile = () => join(host.dataDir, 'recent.json')
  const need = (): string => {
    if (!root) throw new Error('Chưa chọn workspace')
    return root
  }
  const fixed = () => {
    if (host.fixedWorkspace) throw new Error('Bản web dùng một workspace cố định trên server')
  }

  /** Follow the workspace folder and tell the page when something else changes it. */
  function watchRoot(): void {
    watch?.stop()
    watch = null
    if (!root) return
    void purgeExpired(root).catch(() => 0) // trash older than 30 days
    watch = startSyncWatch(root, {
      indexDir: join(host.dataDir, 'index'),
      pollMs: 60_000,
      onEvent: (e) => host.emit('sync:event', e)
    })
  }

  /**
   * Tell the sync watcher that these paths (pages, or folders: every page inside; pages that no longer exist after a
   * rename too) were just changed by the app,
   * so it does not report them as edits from another machine.
   */
  async function markOwn(rels: string[], r: string | null = root): Promise<void> {
    if (!watch || !root || root !== r) return
    const w = watch
    const all: string[] = []
    const walk = async (rel: string): Promise<void> => {
      const st = await fsp.stat(join(root!, rel)).catch(() => null)
      if (st?.isDirectory()) for (const n of await fsp.readdir(join(root!, rel))) await walk(`${rel}/${n}`)
      else if (rel.endsWith('.md')) all.push(rel) // a page (the watcher looks at nothing else: a video is never read for this)
    }
    for (const r of rels) await walk(r)
    await Promise.all(all.map((r) => w.ownWrite(r, async () => undefined)))
  }

  /**
   * Renames, moves, trashing, the writes that touch the same pages and rows (title sync, cell edits, restores) and
   * workspace switches run one at a time (the web server queues every write too): a second move must not walk the
   * pages while the first one is rewriting their links, a cell edit must not land between a row's read and its rewrite,
   * and no switch may happen halfway through a move.
   */
  let queue: Promise<unknown> = Promise.resolve()
  const exclusive = <T>(fn: () => Promise<T>): Promise<T> => {
    const run = queue.then(fn, fn)
    queue = run.catch(() => undefined)
    return run
  }

  /** Point links at a renamed page/folder/database to its new path; these writes are the app's own. */
  async function relink(from: string, to: string, r: string = need()): Promise<void> {
    if (from === to || r !== root) return // the workspace in which it moved, never the next one
    await moveHistory(r, from, to).catch(() => undefined) // history must not block a rename
    // temp file then rename, as every other page and row save: a crash or a lock mid-write leaves no cut-off page
    // a database row keeps the created time its old file's birth time gave it (the rename gives it a new one)
    const write = (rel: string, text: string) => ownWrite(rel, async () => {
      const file = join(r, rel)
      const tmp = `${file}.${process.pid}.tmp`
      const out = await keepRowCreatedTime(file, text)
      try { await fsp.writeFile(tmp, out, 'utf8'); await fsp.rename(tmp, file) } catch (e) { await fsp.rm(tmp, { force: true }); throw e }
    })
    await rewriteLinks(r, from, to, write)
    await relinkProps(r, from, to, write).catch(() => []) // "files" cells and relation targets that name the old path
    // the attachments folder (or a folder holding it) moved: new attachments go where the old ones now are
    // only a config read whole (or none yet: the defaults): an unreadable file must never be overwritten with defaults
    const cfg = join(r, '.workspace', 'config.json')
    const c = await fsp.readFile(cfg, 'utf8').then((t) => normalizeConfig(JSON.parse(t)), (e: NodeJS.ErrnoException) => (e.code === 'ENOENT' ? normalizeConfig({}) : null)).catch(() => null)
    const att = c?.attachments.replace(/\/+$/, '')
    if (c && att && (att === from || att.startsWith(`${from}/`))) await ownWrite('.workspace/config.json', () => writeConfig(r, { ...c, attachments: `${to}${att.slice(from.length)}/` })).catch(() => undefined)
  }

  /** Snapshots live in the local data folder, never inside the synced workspace. */
  const snapshotDir = (ws: string) => join(host.dataDir, 'snapshots', createHash('sha1').update(ws.toLowerCase()).digest('hex').slice(0, 12))

  /** The index is a binary file, so it lives in the local data folder and never in the synced workspace. */
  function openIndex(ws: string): SearchIndex {
    const base = join(host.dataDir, 'index')
    mkdirSync(base, { recursive: true })
    const id = createHash('sha1').update(ws.toLowerCase()).digest('hex').slice(0, 12)
    return new SearchIndex(join(base, `${id}.sqlite`))
  }

  async function open(ws: string, opts: { remember?: boolean } = {}): Promise<void> {
    root = ws
    void snapshotIfDue(ws, snapshotDir(ws)).catch(() => null) // weekly, in the background
    index?.close()
    index = openIndex(ws)
    watchRoot()
    if (opts.remember !== false) await addRecent(recentFile(), ws)
    await host.opened?.(ws).catch(() => undefined) // HKB unreachable: the workspace opens all the same
  }

  const h: Record<string, Handler> = {
    'attach:save': (page: string, name: string, bytes: ArrayBuffer | Uint8Array) => saveAttachment(need(), page, name, new Uint8Array(bytes)),
    'links:pages': () => allPages(need()),
    'links:backlinks': (page: string, extra?: unknown) => backlinks(need(), page, Array.isArray(extra) ? extra.filter((x): x is string => typeof x === 'string') : []),
    'shell:openExternal': (url: string) => {
      if (!/^https?:\/\//i.test(url)) throw new Error('Chỉ mở được liên kết http/https')
      return host.openExternal(url)
    },
    'shell:openFile': async (rel: string) => {
      const kind = await entryKind(need(), rel)
      if (!kind) throw new Error(`Không tìm thấy “${rel}” trong workspace`)
      const real = await realInside(need(), rel, true) // a link named x.png must not hand the system something else
      // a folder opens in the file manager; of files only documents/images, never programs or scripts
      if (kind === 'file' && (!OPENABLE.test(rel) || !OPENABLE.test(real))) throw new Error('Không mở loại tệp này bằng ứng dụng ngoài')
      return failed(await host.openPath(real))
    },
    'files:kind': (rel: string) => entryKind(need(), rel),
    'workspace:current': () => root,
    // HKB workspaces (hant-notidian#102, #104): the desktop app replaces these; on the web HKB is always there
    'hkb:status': () => ({ available: false, state: 'off', origin: '', persistent: false }),
    'hkb:add': () => { throw new Error('Thêm HKB chỉ có trên bản desktop') },
    'hkb:login': () => { throw new Error('Đăng nhập HKB chỉ có trên bản desktop') },
    'hkb:logout': () => ({ available: false, state: 'off', origin: '', persistent: false }),
    'hkb:cancel': () => ({ available: false, state: 'off', origin: '', persistent: false }),
    'workspace:recent': async () => (host.fixedWorkspace ? (root ? [root] : []) : existingOnly(await loadRecent(recentFile()))),
    'workspace:open': async (ws: string) => {
      fixed()
      if (!(await existingOnly([ws])).length) throw new Error('Thư mục không còn tồn tại')
      await exclusive(() => open(ws)) // after a move or rename still running in the current one
      return ws
    },
    'workspace:reveal': () => host.openPath(need()),
    'workspace:locations': async () => {
      const list = host.fixedWorkspace ? (root ? [root] : []) : await existingOnly(await loadRecent(recentFile()))
      return list.map((p) => ({ path: p, inOneDrive: oneDriveInfo(p).inOneDrive }))
    },
    'workspace:remove': async (ws: string) => { fixed(); await removeRecent(recentFile(), ws) },
    'workspace:oneDriveFolders': () => (host.fixedWorkspace ? [] : oneDriveFolders()),
    'workspace:create': async (parent: string, name: string) => {
      fixed()
      if (!oneDriveFolders().some((d) => d.toLowerCase() === parent.toLowerCase())) throw new Error('Chỉ tạo workspace mới trong thư mục OneDrive đã phát hiện')
      const ws = await createWorkspace(parent, name)
      await exclusive(() => open(ws)) // after a move or rename still running in the current one
      return ws
    },
    'workspace:move': async (parent?: string) => {
      fixed()
      const to = parent ?? (await host.pickFolder('Chọn thư mục đích cho workspace'))
      if (!to) return null
      const ws = await copyWorkspace(need(), to)
      await exclusive(() => open(ws)) // after a move or rename still running in the current one
      return ws
    },
    'workspace:choose': async () => {
      fixed()
      const dir = await host.pickFolder('Chọn thư mục workspace (trong OneDrive)')
      if (!dir) return null
      await exclusive(() => open(dir))
      return dir
    },
    'shell:reveal': async (rel: string) => {
      if (!(await entryKind(need(), rel))) throw new Error(`Không tìm thấy “${rel}” trong workspace`)
      return host.showItem(await realInside(need(), rel, true))
    },
    'pages:delete': (rel: string) => exclusive(() => ownWrite(rel, () => moveToTrash(need(), rel))),
    'trash:list': () => listTrash(need()),
    'trash:restore': (id: string) => exclusive(() => restore(need(), id)),
    'trash:purge': (id: string) => purge(need(), id),
    'journal:open': async () => {
      const rel = journalPath(new Date())
      try {
        await readPage(need(), rel)
      } catch {
        await createPage(need(), rel)
      }
      return rel
    },
    'pages:list': () => listPages(need()),
    'files:list': (open?: string[] | null) => listTree(need(), '', undefined, Array.isArray(open) ? open : null),
    'files:readText': (rel: string, since?: number | null) => readText(need(), rel, since),
    // the workspace is fixed when the call arrives: a switch meanwhile must not send the text to the next one.
    // No history snapshot: the history panel is for pages; the mtime check guards against overwriting.
    'files:writeText': (rel: string, text: string, base?: number, force?: boolean, format?: TextFormat) => {
      const r = need()
      return ownWrite(rel, () => writeText(r, rel, text, base, force, format))
    },
    'files:create': (rel: string) => ownWrite(rel, () => createFile(need(), rel)),
    'files:move': (rel: string, toDir: string) => exclusive(async () => {
      const r = need()
      const to = await moveEntry(r, rel, toDir)
      await markOwn([rel, to], r)
      await relink(rel, to, r).catch(() => undefined) // the move already happened: the page must follow it, links or not
      return to
    }),
    'files:copy': (rel: string, toDir: string) => exclusive(async () => {
      const r = need()
      const to = await copyEntry(r, rel, toDir)
      await markOwn([to], r)
      return to
    }),
    'pages:read': (rel: string) => readPage(need(), rel),
    'pages:write': async (rel: string, data: Record<string, unknown>, body: string) => {
      await snapshotBefore(need(), rel).catch(() => false) // history must never block saving
      await ownWrite(rel, () => writePage(need(), rel, data, body))
    },
    'history:list': (rel: string) => listVersions(need(), rel),
    'history:read': (rel: string, id: string) => readVersion(need(), rel, id),
    'history:restore': (rel: string, id: string) => exclusive(() => ownWrite(rel, () => restoreVersion(need(), rel, id))),
    'sync:onedrive': () => oneDriveInfo(need()),
    'sync:status': () => syncStatus(need(), join(host.dataDir, 'index')),
    'pages:create': async (rel: string) => {
      const c = await readConfig(need())
      return createPage(need(), rel, { naming: c.fileNaming, template: c.pageTemplate })
    },
    'pages:readRaw': (rel: string) => readRaw(need(), rel),
    'conflicts:list': () => listConflicts(need()),
    'conflicts:resolve': (c: Conflict, how: Resolution, merged?: string) => resolveConflict(need(), c, how, merged),
    'db:list': () => listDatabasesWithIcons(need()),
    'pages:relinkPending': (from: string, to: string, page: string, text: string) => relinkPending(need(), from, to, page, text),
    'pages:syncTitle': (rel: string) => exclusive(async () => {
      const ws = need()
      const r = await ownWrite(rel, () => syncTitle(ws, rel))
      if (r.renamed) { await markOwn([rel, r.path], ws); await relink(rel, r.path, ws) }
      return r
    }),
    'pages:rename': (rel: string, name: string) => exclusive(async () => { const r = need(); const to = await renameEntry(r, rel, name); await markOwn([rel, to], r); await relink(rel, to, r).catch(() => undefined); return to }),
    'pages:duplicate': async (rel: string) => { const to = await duplicatePage(need(), rel); await markOwn([to]); return to },
    'pages:setIcon': (rel: string, icon: string) => ownWrite(rel, () => setPageIcon(need(), rel, icon)),
    'db:setIcon': (rel: string, icon: string) => setDatabaseIcon(need(), rel, icon),
    'db:rename': (rel: string, name: string) => exclusive(async () => { const r = need(); const to = await renameDatabase(r, rel, name); await markOwn([rel, to], r); await relink(rel, to, r); return to }),
    'folders:create': (rel: string) => createFolder(need(), rel),
    'db:create': (schema: Schema) => createDatabase(need(), schema),
    'db:read': (rel: string) => readDatabase(need(), rel),
    'db:updateSchema': (rel: string, cols: Column[]) => updateSchema(need(), rel, cols),
    'db:addRow': (rel: string, template?: string, extra?: Record<string, unknown>) => addRow(need(), rel, template, extra ?? {}),
    'db:settings': (rel: string, patch: Parameters<typeof updateSettings>[2]) => updateSettings(need(), rel, patch),
    'db:renameKey': (rel: string, from: string, to: string) => renameColumnKey(need(), rel, from, to),
    'db:delete': (rel: string) => exclusive(() => deleteDatabase(need(), rel)),
    'db:validate': async (rel: string) => validateRows(await readDatabase(need(), rel)),
    'db:reveal': (rel: string) => host.openPath(safeJoin(need(), rel)),
    'db:templates': (rel: string) => listRowTemplates(need(), rel),
    'db:saveTemplate': (rel: string, name: string, fromRow?: string) => saveRowTemplate(need(), rel, name, fromRow),
    'db:deleteTemplate': (rel: string, name: string) => deleteRowTemplate(need(), rel, name),
    'db:exportCsv': async (rel: string) => {
      const db = await readDatabase(need(), rel)
      const file = await host.saveFile(`${db.schema.name}.csv`, toCsv(db), [{ name: 'CSV', extensions: ['csv'] }])
      return file ? { file, rows: db.rows.length } : null
    },
    'db:importCsv': async (rel?: string, name?: string) => {
      const picked = await host.pickFile('Chọn tệp CSV hoặc Excel', [{ name: 'CSV / Excel', extensions: ['csv', 'xlsx'] }])
      if (!picked) return null
      const bytes = await fsp.readFile(picked)
      const text = /\.xlsx$/i.test(picked) ? xlsxToCsv(bytes) : bytes.toString('utf8')
      if (rel) return { path: rel, ...(await importCsvRows(need(), rel, text)) }
      const made = await createDatabaseFromCsv(need(), name?.trim() || 'Nhập CSV', text)
      return { path: made.path, rows: made.rows, skipped: [] as string[], ambiguous: [] as string[], unmatched: [] as string[] }
    },
    'db:updateCell': (rel: string, id: string, col: string, v: unknown) => exclusive(async () => {
      const naming = (await readConfig(need())).fileNaming
      const row = `${rel}/${id}.md`
      const next = await ownWrite(row, () => updateCell(need(), rel, id, col, v, naming))
      // a title edit can rename the row file: both names are the app's own change, not another machine's
      if (next !== id) await markOwn([row, `${rel}/${next}.md`])
      return next
    }),
    'db:pressButton': async (rel: string, id: string, col: string) => pressButton(need(), rel, id, col, (await readConfig(need())).fileNaming),
    'db:deleteRow': (rel: string, id: string) => deleteRow(need(), rel, id),
    'search:query': async (q: string) => {
      if (!index) throw new Error('Chưa chọn workspace')
      await index.reindex(need())
      const dbs = await listDatabases(need()).catch(() => [])
      const named = await Promise.all(dbs.map(async (d) => ({ path: d.path, name: await fsp.readFile(join(need(), d.path, 'schema.json'), 'utf8').then((t) => (JSON.parse(t) as { name?: string }).name || d.name).catch(() => d.name) })))
      return typeHits(index.search(q), q, named)
    },
    'keymap:read': () => readKeymap(need()),
    'keymap:write': (m: unknown) => writeKeymap(need(), m),
    'config:read': () => readConfig(need()),
    'config:write': (c: Partial<WorkspaceConfig>) => writeConfig(need(), c),
    'data:export': async () => {
      const dir = await host.pickFolder('Chọn nơi lưu bản xuất')
      if (!dir) return null
      return { dest: dir, files: await exportWorkspace(need(), dir) }
    },
    'data:import': async () => {
      const dir = await host.pickFolder('Chọn thư mục Markdown cần nhập')
      if (!dir) return null
      return importFolder(need(), dir)
    },
    'snapshot:list': () => listSnapshots(snapshotDir(need())),
    'snapshot:create': () => createSnapshot(need(), snapshotDir(need())),
    'snapshot:restore': async (name: string) => {
      const ws = need()
      const hit = (await listSnapshots(snapshotDir(ws))).find((s) => s.name === name)
      if (!hit) throw new Error('Không tìm thấy bản snapshot này')
      const dest = await restoreSnapshot(hit.file, dirname(ws), basename(ws))
      try { void host.showItem(dest) } catch { /* no file manager (web) */ }
      return dest
    },
    'snapshot:reveal': () => host.openPath(snapshotDir(need())),
    'export:run': async (scope: Scope, format: ExportFormat | 'pdf') => {
      const ws = need()
      let name: string
      let data: Buffer
      if (format === 'pdf') {
        const pages = await collectPages(ws, scope)
        if (!pages.length) throw new Error('Phạm vi này không có trang nào')
        const label = scopeLabel(ws, scope)
        const html = await buildHtml(ws, pages, label)
        if (host.htmlToPdf) {
          data = await host.htmlToPdf(html)
          name = `${label}.pdf`
        } else {
          // no printer here: hand over the HTML, which the browser prints to PDF
          data = Buffer.from(html, 'utf8')
          name = `${label}.html`
        }
      } else {
        const b = await buildExport(ws, scope, format)
        name = b.name; data = b.data
      }
      const file = await host.saveFile(name, data)
      if (!file) return null
      try { void host.showItem(file) } catch { /* no file manager (web) */ }
      return { file }
    },
    'import:run': async (kind: 'notion' | 'obsidian'): Promise<ImportResult | null> => {
      const ws = need()
      const progress = (done: number, total: number, what: string) => host.emit('import:progress', { done, total, what })
      if (kind === 'notion') {
        const zip = await host.pickFile('Chọn file .zip xuất từ Notion', [{ name: 'Notion export', extensions: ['zip'] }])
        if (!zip) return null
        return importNotionZip(ws, zip, progress)
      }
      const dir = await host.pickFolder('Chọn thư mục Obsidian vault')
      if (!dir) return null
      return importObsidianVault(ws, dir, progress)
    },
    'comments:who': () => host.who(),
    'comments:list': (page: string) => listThreads(need(), page),
    'comments:add': (page: string, anchor: string, text: string) => ownWrite(page, () => addThread(need(), page, anchor, text, host.who())),
    'comments:reply': (page: string, id: string, text: string) => ownWrite(page, () => reply(need(), page, id, text, host.who())),
    'comments:resolve': (page: string, id: string, r: boolean) => ownWrite(page, () => setResolved(need(), page, id, r))
  }

  return {
    handlers: h,
    open,
    async openLast() {
      const last = (await existingOnly(await loadRecent(recentFile())))[0]
      if (!last) return null
      root = last
      index = openIndex(last)
      watchRoot()
      await host.opened?.(last).catch(() => undefined) // an HKB workspace shows its HKB at start too
      return last
    },
    root: () => root,
    close() {
      watch?.stop()
      index?.close()
    }
  }
}
