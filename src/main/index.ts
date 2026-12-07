import { app, BrowserWindow, dialog, ipcMain } from 'electron'
import { join } from 'path'
import { listPages, readPage, writePage, createPage } from './workspace'

let root: string | null = null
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
  ipcMain.handle('workspace:choose', async () => {
    const r = await dialog.showOpenDialog({ properties: ['openDirectory', 'createDirectory'], title: 'Chọn thư mục workspace (trong OneDrive)' })
    if (r.canceled || !r.filePaths[0]) return null
    root = r.filePaths[0]
    return root
  })
  ipcMain.handle('pages:list', () => listPages(need()))
  ipcMain.handle('pages:read', (_e, rel: string) => readPage(need(), rel))
  ipcMain.handle('pages:write', (_e, rel: string, data: Record<string, unknown>, body: string) => writePage(need(), rel, data, body))
  ipcMain.handle('pages:create', (_e, rel: string) => createPage(need(), rel))
  createWindow()
})

app.on('window-all-closed', () => app.quit())
