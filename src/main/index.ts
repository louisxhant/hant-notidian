import { createHash } from 'crypto'
import { mkdirSync } from 'fs'
import { readConfig, writeConfig, exportWorkspace, importFolder, type WorkspaceConfig } from './config'
import { userInfo } from 'os'
import { listThreads, addThread, reply, setResolved } from './comments'
import { SearchIndex } from './search'
import { app, BrowserWindow, dialog, ipcMain } from 'electron'
import { join } from 'path'
import { listPages, readPage, writePage, createPage, readRaw } from './workspace'
import { listDatabases, createDatabase, readDatabase, addRow, updateCell, deleteRow, type Schema } from './databases'
import { listConflicts, resolveConflict, type Conflict, type Resolution } from './conflicts'

let root: string | null = null
let index: SearchIndex | null = null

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
  const win = new BrowserWindow({
    width: 1280,
    height: 820,
    webPreferences: { preload: join(__dirname, '../preload/index.js'), contextIsolation: true, nodeIntegration: false }
  })
  if (process.env['ELECTRON_RENDERER_URL']) win.loadURL(process.env['ELECTRON_RENDERER_URL'])
  else win.loadFile(join(__dirname, '../renderer/index.html'))
}

app.whenReady().then(() => {
  // Lets automated runs open a workspace without the native folder dialog.
  const preset = process.env['NOTIDIAN_WORKSPACE']
  if (preset) {
    root = preset
    index = openIndex(root)
  }
  ipcMain.handle('workspace:current', () => root)
  ipcMain.handle('workspace:choose', async () => {
    const r = await dialog.showOpenDialog({ properties: ['openDirectory', 'createDirectory'], title: 'Chọn thư mục workspace (trong OneDrive)' })
    if (r.canceled || !r.filePaths[0]) return null
    root = r.filePaths[0]
    index?.close()
    index = openIndex(root)
    return root
  })
  ipcMain.handle('pages:list', () => listPages(need()))
  ipcMain.handle('pages:read', (_e, rel: string) => readPage(need(), rel))
  ipcMain.handle('pages:write', (_e, rel: string, data: Record<string, unknown>, body: string) => writePage(need(), rel, data, body))
  ipcMain.handle('pages:create', (_e, rel: string) => createPage(need(), rel))
  ipcMain.handle('pages:readRaw', (_e, rel: string) => readRaw(need(), rel))
  ipcMain.handle('conflicts:list', () => listConflicts(need()))
  ipcMain.handle('conflicts:resolve', (_e, c: Conflict, how: Resolution, merged?: string) => resolveConflict(need(), c, how, merged))
  ipcMain.handle('db:list', () => listDatabases(need()))
  ipcMain.handle('db:create', (_e, schema: Schema) => createDatabase(need(), schema))
  ipcMain.handle('db:read', (_e, rel: string) => readDatabase(need(), rel))
  ipcMain.handle('db:addRow', (_e, rel: string) => addRow(need(), rel))
  ipcMain.handle('db:updateCell', (_e, rel: string, id: string, col: string, v: unknown) => updateCell(need(), rel, id, col, v))
  ipcMain.handle('db:deleteRow', (_e, rel: string, id: string) => deleteRow(need(), rel, id))
  ipcMain.handle('search:query', async (_e, q: string) => {
    if (!index) throw new Error('Chưa chọn workspace')
    await index.reindex(need())
    return index.search(q)
  })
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
  const who = () => userInfo().username
  ipcMain.handle('comments:list', (_e, page: string) => listThreads(need(), page))
  ipcMain.handle('comments:add', (_e, page: string, anchor: string, text: string) => addThread(need(), page, anchor, text, who()))
  ipcMain.handle('comments:reply', (_e, page: string, id: string, text: string) => reply(need(), page, id, text, who()))
  ipcMain.handle('comments:resolve', (_e, page: string, id: string, r: boolean) => setResolved(need(), page, id, r))
  createWindow()
})

app.on('window-all-closed', () => {
  index?.close()
  app.quit()
})
