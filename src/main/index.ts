import { createHash } from 'crypto'
import { mkdirSync, existsSync } from 'fs'
import { readKeymap, writeKeymap } from './keymapStore'
import { readConfig, writeConfig, exportWorkspace, importFolder, type WorkspaceConfig } from './config'
import { userInfo } from 'os'
import { listThreads, addThread, reply, setResolved } from './comments'
import { SearchIndex, typeHits } from './search'
import { app, BrowserWindow, dialog, ipcMain, shell, protocol, net } from 'electron'
import { pathToFileURL } from 'url'
import { extname } from 'path'
import { snapshotBefore, listVersions, readVersion, restoreVersion, moveHistory } from './history'
import { syncStatus, oneDriveInfo } from './syncstatus'
import { startSyncWatch, type SyncWatch } from './syncwatch'
import { saveAttachment, allPages, backlinks, isImage } from './attachments'
import { renameEntry, duplicatePage, setPageIcon, setDatabaseIcon, renameDatabase, listDatabasesWithIcons, createFolder, rewriteLinks, relinkPending } from './pageOps'
import { renameEntry, duplicatePage, setPageIcon, setDatabaseIcon, renameDatabase, listDatabasesWithIcons, createFolder, rewriteLinks, syncTitle } from './pageOps'
import { addRecent, loadRecent, existingOnly, removeRecent } from './recent'
import { copyWorkspace, createWorkspace, oneDriveFolders } from './workspaceops'
import { moveToTrash, listTrash, restore, purge, purgeExpired } from './trash'
import { journalPath } from './journal'
import { safeJoin } from './workspace'
import { join, dirname, basename } from 'path'
import { promises as fsp } from 'fs'
import { listPages, readPage, writePage, createPage, readRaw } from './workspace'
import { listDatabases, createDatabase, readDatabase, addRow, updateCell, pressButton, deleteRow, updateSchema, updateSettings, renameColumnKey, deleteDatabase, type Schema, type Column } from './databases'
import { toCsv, createDatabaseFromCsv, importCsvRows, validateRows, listRowTemplates, saveRowTemplate, deleteRowTemplate } from './dbtools'
import { createSnapshot, snapshotIfDue, listSnapshots, restoreSnapshot } from './snapshot'
import { buildExport, collectPages, buildHtml, scopeLabel, type Scope, type ExportFormat } from './exporter'
import { importNotionZip, importObsidianVault, type ImportResult } from './importer'
import { xlsxToCsv } from './xlsx'
import { listConflicts, resolveConflict, type Conflict, type Resolution } from './conflicts'

// Pasted/attached images are shown through this scheme (the page itself cannot load file:// URLs).
protocol.registerSchemesAsPrivileged([{ scheme: 'notidian-asset', privileges: { standard: true, secure: true, supportFetchAPI: true } }])

let root: string | null = null
let index: SearchIndex | null = null
let win: BrowserWindow | null = null
let watch: SyncWatch | null = null
const ownWrite = <T>(rel: string, write: () => Promise<T>): Promise<T> => (watch ? watch.ownWrite(rel, write) : write())
const dataDir = () => join(process.env['LOCALAPPDATA'] ?? app.getPath('userData'), 'notidian')
const recentFile = () => join(dataDir(), 'recent.json')

/** Follow the workspace folder and tell the window when OneDrive changes something. */
function watchRoot(): void {
  watch?.stop()
  watch = null
  if (!root) return
  void purgeExpired(root).catch(() => 0) // trash older than 30 days
  watch = startSyncWatch(root, {
    indexDir: join(dataDir(), 'index'),
    pollMs: 60_000,
    onEvent: (e) => win?.webContents.send('sync:event', e)
  })
}

/**
 * Tell the sync watcher that these paths (pages, or folders: every page inside) were just changed by the app,
 * so it does not report them as edits from another machine.
 */
async function markOwn(rels: string[]): Promise<void> {
  if (!watch || !root) return
  const w = watch
  const all: string[] = []
  const walk = async (rel: string): Promise<void> => {
    const st = await fsp.stat(join(root!, rel)).catch(() => null)
    if (st?.isDirectory()) for (const n of await fsp.readdir(join(root!, rel))) await walk(`${rel}/${n}`)
    else all.push(rel) // a page, or a path that no longer exists after a rename
  }
  for (const r of rels) await walk(r)
  await Promise.all(all.map((r) => w.ownWrite(r, async () => undefined)))
}

/** Point links at a renamed page/folder/database to its new path; these writes are the app's own. */
async function relink(from: string, to: string): Promise<void> {
  if (from === to) return
  await moveHistory(need(), from, to).catch(() => undefined) // history must not block a rename
  const r = need()
  await rewriteLinks(r, from, to, (rel, text) => ownWrite(rel, () => fsp.writeFile(join(r, rel), text, 'utf8')))
}

/** Snapshots live in %LOCALAPPDATA%, never inside the synced workspace. */
const snapshotDir = (ws: string) => join(dataDir(), 'snapshots', createHash('sha1').update(ws.toLowerCase()).digest('hex').slice(0, 12))

async function useWorkspace(ws: string): Promise<void> {
  root = ws
  void snapshotIfDue(ws, snapshotDir(ws)).catch(() => null) // weekly, in the background
  index?.close()
  index = openIndex(ws)
  watchRoot()
  await addRecent(recentFile(), ws)
}

/** The index is a binary file, so it lives in %LOCALAPPDATA% and never in the synced workspace. */
function openIndex(ws: string): SearchIndex {
  const base = join(process.env['LOCALAPPDATA'] ?? app.getPath('userData'), 'notidian', 'index')
  mkdirSync(base, { recursive: true })
  const id = createHash('sha1').update(ws.toLowerCase()).digest('hex').slice(0, 12)
  return new SearchIndex(join(base, `${id}.sqlite`))
}
const need = (): string => {
  if (!root) throw new Error('Chưa chọn workspace')
  return root
}

function createWindow(): void {
  win = new BrowserWindow({
    ...(existsSync(join(__dirname, '../../build/icon.png')) ? { icon: join(__dirname, '../../build/icon.png') } : {}),
    title: 'Notidian',
    width: 1280,
    height: 820,
    webPreferences: { preload: join(__dirname, '../preload/index.js'), contextIsolation: true, nodeIntegration: false }
  })
  // Electron's stock File/Edit/View/Window bar does nothing for this app; editing keys work without it
  win.removeMenu()
  // never let a link replace the app: external links open in the browser, everything else is blocked
  const w = win
  w.on('closed', () => { win = null })
  w.webContents.on('will-navigate', (e, url) => {
    if (url !== w.webContents.getURL()) e.preventDefault()
  })
  w.webContents.setWindowOpenHandler(({ url }) => {
    // web links, and the mailto: / tel: links of e-mail and phone properties, go to the system's apps
    if (/^(https?:\/\/|mailto:|tel:)/i.test(url)) shell.openExternal(url)
    return { action: 'deny' }
  })
  if (process.env['ELECTRON_RENDERER_URL']) w.loadURL(process.env['ELECTRON_RENDERER_URL'])
  else w.loadFile(join(__dirname, '../renderer/index.html'))
}

app.whenReady().then(async () => {
  // Lets automated runs open a workspace without the native folder dialog.
  const preset = process.env['NOTIDIAN_WORKSPACE']
  if (preset) {
    root = preset
    index = openIndex(root)
    watchRoot()
  } else {
    // reopen the last workspace if it still exists
    const last = (await existingOnly(await loadRecent(recentFile())))[0]
    if (last) {
      root = last
      index = openIndex(last)
      watchRoot()
    }
  }
  protocol.handle('notidian-asset', (req) => {
    const rel = decodeURIComponent(new URL(req.url).pathname).replace(/^\/+/, '')
    if (!isImage(rel)) return new Response('Not allowed', { status: 403 })
    try {
      return net.fetch(pathToFileURL(safeJoin(need(), rel)).toString())
    } catch {
      return new Response('Not found', { status: 404 })
    }
  })
  ipcMain.handle('attach:save', (_e, page: string, name: string, bytes: ArrayBuffer) => saveAttachment(need(), page, name, new Uint8Array(bytes)))
  ipcMain.handle('links:pages', () => allPages(need()))
  ipcMain.handle('links:backlinks', (_e, page: string) => backlinks(need(), page))
  ipcMain.handle('shell:openExternal', (_e, url: string) => {
    if (!/^https?:\/\//i.test(url)) throw new Error('Chỉ mở được liên kết http/https')
    return shell.openExternal(url)
  })
  ipcMain.handle('shell:openFile', (_e, rel: string) => {
    // only open documents/images from the workspace, never programs or scripts
    if (!/\.(png|jpe?g|gif|webp|svg|pdf|txt|csv|zip|docx|xlsx|pptx)$/i.test(extname(rel))) throw new Error('Không mở loại tệp này')
    return shell.openPath(safeJoin(need(), rel))
  })
  ipcMain.handle('workspace:current', () => root)
  ipcMain.handle('workspace:recent', async () => existingOnly(await loadRecent(recentFile())))
  ipcMain.handle('workspace:open', async (_e, ws: string) => {
    if (!(await existingOnly([ws])).length) throw new Error('Thư mục không còn tồn tại')
    await useWorkspace(ws)
    return ws
  })
  ipcMain.handle('workspace:reveal', () => shell.openPath(need()))
  ipcMain.handle('workspace:locations', async () => (await existingOnly(await loadRecent(recentFile()))).map((p) => ({ path: p, inOneDrive: oneDriveInfo(p).inOneDrive })))
  ipcMain.handle('workspace:remove', async (_e, ws: string) => { await removeRecent(recentFile(), ws) })
  ipcMain.handle('workspace:oneDriveFolders', () => oneDriveFolders())
  ipcMain.handle('workspace:create', async (_e, parent: string, name: string) => {
    if (!oneDriveFolders().some((d) => d.toLowerCase() === parent.toLowerCase())) throw new Error('Chỉ tạo workspace mới trong thư mục OneDrive đã phát hiện')
    const ws = await createWorkspace(parent, name)
    await useWorkspace(ws)
    return ws
  })
  ipcMain.handle('workspace:move', async (_e, parent?: string) => {
    let to = parent
    if (!to) {
      const r = await dialog.showOpenDialog({ properties: ['openDirectory', 'createDirectory'], title: 'Chọn thư mục đích cho workspace' })
      if (r.canceled || !r.filePaths[0]) return null
      to = r.filePaths[0]
    }
    const ws = await copyWorkspace(need(), to)
    await useWorkspace(ws)
    return ws
  })
  ipcMain.handle('shell:reveal', (_e, rel: string) => shell.showItemInFolder(safeJoin(need(), rel)))
  ipcMain.handle('pages:delete', (_e, rel: string) => ownWrite(rel, () => moveToTrash(need(), rel)))
  ipcMain.handle('trash:list', () => listTrash(need()))
  ipcMain.handle('trash:restore', (_e, id: string) => restore(need(), id))
  ipcMain.handle('trash:purge', (_e, id: string) => purge(need(), id))
  ipcMain.handle('journal:open', async () => {
    const rel = journalPath(new Date())
    try {
      await readPage(need(), rel)
    } catch {
      await createPage(need(), rel)
    }
    return rel
  })
  ipcMain.handle('workspace:choose', async () => {
    const r = await dialog.showOpenDialog({ properties: ['openDirectory', 'createDirectory'], title: 'Chọn thư mục workspace (trong OneDrive)' })
    if (r.canceled || !r.filePaths[0]) return null
    await useWorkspace(r.filePaths[0])
    return r.filePaths[0]
  })
  ipcMain.handle('pages:list', () => listPages(need()))
  ipcMain.handle('pages:read', (_e, rel: string) => readPage(need(), rel))
  ipcMain.handle('pages:write', async (_e, rel: string, data: Record<string, unknown>, body: string) => {
    await snapshotBefore(need(), rel).catch(() => false) // history must never block saving
    await ownWrite(rel, () => writePage(need(), rel, data, body))
  })
  ipcMain.handle('history:list', (_e, rel: string) => listVersions(need(), rel))
  ipcMain.handle('history:read', (_e, rel: string, id: string) => readVersion(need(), rel, id))
  ipcMain.handle('history:restore', (_e, rel: string, id: string) => ownWrite(rel, () => restoreVersion(need(), rel, id)))
  ipcMain.handle('sync:onedrive', () => oneDriveInfo(need()))
  ipcMain.handle('sync:status', () => syncStatus(need(), join(dataDir(), 'index')))
  ipcMain.handle('pages:create', async (_e, rel: string) => {
    const c = await readConfig(need())
    return createPage(need(), rel, { naming: c.fileNaming, template: c.pageTemplate })
  })
  ipcMain.handle('pages:readRaw', (_e, rel: string) => readRaw(need(), rel))
  ipcMain.handle('conflicts:list', () => listConflicts(need()))
  ipcMain.handle('conflicts:resolve', (_e, c: Conflict, how: Resolution, merged?: string) => resolveConflict(need(), c, how, merged))
  ipcMain.handle('db:list', () => listDatabasesWithIcons(need()))
  ipcMain.handle('pages:relinkPending', (_e, from: string, to: string, page: string, text: string) => relinkPending(need(), from, to, page, text))
  ipcMain.handle('pages:syncTitle', async (_e, rel: string) => {
    const r = await ownWrite(rel, () => syncTitle(need(), rel))
    if (r.renamed) { await markOwn([rel, r.path]); await relink(rel, r.path) }
    return r
  })
  ipcMain.handle('pages:rename', async (_e, rel: string, name: string) => { const to = await renameEntry(need(), rel, name); await markOwn([rel, to]); await relink(rel, to); return to })
  ipcMain.handle('pages:duplicate', async (_e, rel: string) => { const to = await duplicatePage(need(), rel); await markOwn([to]); return to })
  ipcMain.handle('pages:setIcon', (_e, rel: string, icon: string) => ownWrite(rel, () => setPageIcon(need(), rel, icon)))
  ipcMain.handle('db:setIcon', (_e, rel: string, icon: string) => setDatabaseIcon(need(), rel, icon))
  ipcMain.handle('db:rename', async (_e, rel: string, name: string) => { const to = await renameDatabase(need(), rel, name); await markOwn([rel, to]); await relink(rel, to); return to })
  ipcMain.handle('folders:create', (_e, rel: string) => createFolder(need(), rel))
  ipcMain.handle('db:create', (_e, schema: Schema) => createDatabase(need(), schema))
  ipcMain.handle('db:read', (_e, rel: string) => readDatabase(need(), rel))
  ipcMain.handle('db:updateSchema', (_e, rel: string, cols: Column[]) => updateSchema(need(), rel, cols))
  ipcMain.handle('db:addRow', (_e, rel: string, template?: string, extra?: Record<string, unknown>) => addRow(need(), rel, template, extra ?? {}))
  ipcMain.handle('db:settings', (_e, rel: string, patch: Parameters<typeof updateSettings>[2]) => updateSettings(need(), rel, patch))
  ipcMain.handle('db:renameKey', (_e, rel: string, from: string, to: string) => renameColumnKey(need(), rel, from, to))
  ipcMain.handle('db:delete', (_e, rel: string) => deleteDatabase(need(), rel))
  ipcMain.handle('db:validate', async (_e, rel: string) => validateRows(await readDatabase(need(), rel)))
  ipcMain.handle('db:reveal', (_e, rel: string) => shell.openPath(safeJoin(need(), rel)))
  ipcMain.handle('db:templates', (_e, rel: string) => listRowTemplates(need(), rel))
  ipcMain.handle('db:saveTemplate', (_e, rel: string, name: string, fromRow?: string) => saveRowTemplate(need(), rel, name, fromRow))
  ipcMain.handle('db:deleteTemplate', (_e, rel: string, name: string) => deleteRowTemplate(need(), rel, name))
  ipcMain.handle('db:exportCsv', async (_e, rel: string) => {
    const db = await readDatabase(need(), rel)
    const r = await dialog.showSaveDialog({ title: 'Xuất CSV', defaultPath: `${db.schema.name}.csv`, filters: [{ name: 'CSV', extensions: ['csv'] }] })
    if (r.canceled || !r.filePath) return null
    await fsp.writeFile(r.filePath, toCsv(db), 'utf8')
    return { file: r.filePath, rows: db.rows.length }
  })
  ipcMain.handle('db:importCsv', async (_e, rel?: string, name?: string) => {
    const r = await dialog.showOpenDialog({ title: 'Chọn tệp CSV hoặc Excel', properties: ['openFile'], filters: [{ name: 'CSV / Excel', extensions: ['csv', 'xlsx'] }] })
    if (r.canceled || !r.filePaths[0]) return null
    const bytes = await fsp.readFile(r.filePaths[0])
    const text = /\.xlsx$/i.test(r.filePaths[0]) ? xlsxToCsv(bytes) : bytes.toString('utf8')
    if (rel) return { path: rel, ...(await importCsvRows(need(), rel, text)) }
    const made = await createDatabaseFromCsv(need(), name?.trim() || 'Nhập CSV', text)
    return { path: made.path, rows: made.rows, skipped: [] as string[], ambiguous: [] as string[], unmatched: [] as string[] }
  })
  ipcMain.handle('db:updateCell', async (_e, rel: string, id: string, col: string, v: unknown) => {
    const naming = (await readConfig(need())).fileNaming
    const row = `${rel}/${id}.md`
    const next = await ownWrite(row, () => updateCell(need(), rel, id, col, v, naming))
    // a title edit can rename the row file: both names are the app's own change, not another machine's
    if (next !== id) await markOwn([row, `${rel}/${next}.md`])
    return next
  })
  ipcMain.handle('db:pressButton', async (_e, rel: string, id: string, col: string) => pressButton(need(), rel, id, col, (await readConfig(need())).fileNaming))
  ipcMain.handle('db:deleteRow', (_e, rel: string, id: string) => deleteRow(need(), rel, id))
  ipcMain.handle('search:query', async (_e, q: string) => {
    if (!index) throw new Error('Chưa chọn workspace')
    await index.reindex(need())
    const dbs = await listDatabases(need()).catch(() => [])
    const named = await Promise.all(dbs.map(async (d) => ({ path: d.path, name: await fsp.readFile(join(need(), d.path, 'schema.json'), 'utf8').then((t) => (JSON.parse(t) as { name?: string }).name || d.name).catch(() => d.name) })))
    return typeHits(index.search(q), q, named)
  })
  ipcMain.handle('keymap:read', () => readKeymap(need()))
  ipcMain.handle('keymap:write', (_e, m: unknown) => writeKeymap(need(), m))
  ipcMain.handle('config:read', () => readConfig(need()))
  ipcMain.handle('config:write', (_e, c: Partial<WorkspaceConfig>) => writeConfig(need(), c))
  ipcMain.handle('data:export', async () => {
    const r = await dialog.showOpenDialog({ properties: ['openDirectory', 'createDirectory'], title: 'Chọn nơi lưu bản xuất' })
    if (r.canceled || !r.filePaths[0]) return null
    return { dest: r.filePaths[0], files: await exportWorkspace(need(), r.filePaths[0]) }
  })
  ipcMain.handle('data:import', async () => {
    const r = await dialog.showOpenDialog({ properties: ['openDirectory'], title: 'Chọn thư mục Markdown cần nhập' })
    if (r.canceled || !r.filePaths[0]) return null
    return importFolder(need(), r.filePaths[0])
  })
  ipcMain.handle('snapshot:list', () => listSnapshots(snapshotDir(need())))
  ipcMain.handle('snapshot:create', () => createSnapshot(need(), snapshotDir(need())))
  ipcMain.handle('snapshot:restore', async (_e, name: string) => {
    const ws = need()
    const hit = (await listSnapshots(snapshotDir(ws))).find((s) => s.name === name)
    if (!hit) throw new Error('Không tìm thấy bản snapshot này')
    const dest = await restoreSnapshot(hit.file, dirname(ws), basename(ws))
    void shell.showItemInFolder(dest)
    return dest
  })
  ipcMain.handle('snapshot:reveal', () => shell.openPath(snapshotDir(need())))
  ipcMain.handle('export:run', async (_e, scope: Scope, format: ExportFormat | 'pdf') => {
    const ws = need()
    let name: string
    let data: Buffer
    if (format === 'pdf') {
      const pages = await collectPages(ws, scope)
      if (!pages.length) throw new Error('Phạm vi này không có trang nào')
      const label = scopeLabel(ws, scope)
      const html = await buildHtml(ws, pages, label)
      const pdfWin = new BrowserWindow({ show: false, webPreferences: { sandbox: true, javascript: false } })
      try {
        await pdfWin.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(html)}`)
        data = await pdfWin.webContents.printToPDF({ pageSize: 'A4', printBackground: true })
      } finally { pdfWin.destroy() }
      name = `${label}.pdf`
    } else {
      const b = await buildExport(ws, scope, format)
      name = b.name; data = b.data
    }
    const r = await dialog.showSaveDialog({ title: 'Lưu bản xuất', defaultPath: name })
    if (r.canceled || !r.filePath) return null
    await fsp.writeFile(r.filePath, data)
    void shell.showItemInFolder(r.filePath)
    return { file: r.filePath }
  })
  ipcMain.handle('import:run', async (e, kind: 'notion' | 'obsidian'): Promise<ImportResult | null> => {
    const ws = need()
    const progress = (done: number, total: number, what: string) => e.sender.send('import:progress', { done, total, what })
    if (kind === 'notion') {
      const r = await dialog.showOpenDialog({ title: 'Chọn file .zip xuất từ Notion', properties: ['openFile'], filters: [{ name: 'Notion export', extensions: ['zip'] }] })
      if (r.canceled || !r.filePaths[0]) return null
      return importNotionZip(ws, r.filePaths[0], progress)
    }
    const r = await dialog.showOpenDialog({ title: 'Chọn thư mục Obsidian vault', properties: ['openDirectory'] })
    if (r.canceled || !r.filePaths[0]) return null
    return importObsidianVault(ws, r.filePaths[0], progress)
  })
  const who = () => userInfo().username
  ipcMain.handle('comments:who', () => who())
  ipcMain.handle('comments:list', (_e, page: string) => listThreads(need(), page))
  ipcMain.handle('comments:add', (_e, page: string, anchor: string, text: string) => ownWrite(page, () => addThread(need(), page, anchor, text, who())))
  ipcMain.handle('comments:reply', (_e, page: string, id: string, text: string) => ownWrite(page, () => reply(need(), page, id, text, who())))
  ipcMain.handle('comments:resolve', (_e, page: string, id: string, r: boolean) => ownWrite(page, () => setResolved(need(), page, id, r)))
  createWindow()
})

app.on('window-all-closed', () => {
  watch?.stop()
  index?.close()
  app.quit()
})
