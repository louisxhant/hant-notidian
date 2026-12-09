import { existsSync } from 'fs'
import { promises as fsp } from 'fs'
import { userInfo } from 'os'
import { join } from 'path'
import { pathToFileURL } from 'url'
import { app, BrowserWindow, dialog, ipcMain, shell, protocol, net } from 'electron'
import { isImage } from './attachments'
import { safeJoin } from './workspace'
import { createCore, type Host } from './core'

// Pasted/attached images are shown through this scheme (the page itself cannot load file:// URLs).
protocol.registerSchemesAsPrivileged([{ scheme: 'notidian-asset', privileges: { standard: true, secure: true, supportFetchAPI: true } }])

let win: BrowserWindow | null = null

const host: Host = {
  get dataDir() { return join(process.env['LOCALAPPDATA'] ?? app.getPath('userData'), 'notidian') },
  who: () => userInfo().username,
  emit: (channel, payload) => win?.webContents.send(channel, payload),
  async pickFile(title, filters) {
    const r = await dialog.showOpenDialog({ title, properties: ['openFile'], filters })
    return r.canceled || !r.filePaths[0] ? null : r.filePaths[0]
  },
  async pickFolder(title) {
    const r = await dialog.showOpenDialog({ title, properties: ['openDirectory', 'createDirectory'] })
    return r.canceled || !r.filePaths[0] ? null : r.filePaths[0]
  },
  async saveFile(defaultName, data, filters) {
    const r = await dialog.showSaveDialog({ title: 'Lưu tệp', defaultPath: defaultName, ...(filters ? { filters } : {}) })
    if (r.canceled || !r.filePath) return null
    await fsp.writeFile(r.filePath, data)
    return r.filePath
  },
  openPath: (abs) => shell.openPath(abs),
  showItem: (abs) => shell.showItemInFolder(abs),
  openExternal: (url) => shell.openExternal(url),
  async htmlToPdf(html) {
    const pdfWin = new BrowserWindow({ show: false, webPreferences: { sandbox: true, javascript: false } })
    try {
      await pdfWin.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(html)}`)
      return await pdfWin.webContents.printToPDF({ pageSize: 'A4', printBackground: true })
    } finally { pdfWin.destroy() }
  }
}
const core = createCore(host)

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
  if (preset) await core.open(preset, { remember: false })
  else await core.openLast() // reopen the last workspace if it still exists
  protocol.handle('notidian-asset', (req) => {
    const rel = decodeURIComponent(new URL(req.url).pathname).replace(/^\/+/, '')
    const root = core.root()
    if (!isImage(rel) || !root) return new Response('Not allowed', { status: 403 })
    try {
      return net.fetch(pathToFileURL(safeJoin(root, rel)).toString())
    } catch {
      return new Response('Not found', { status: 404 })
    }
  })
  for (const [channel, fn] of Object.entries(core.handlers)) ipcMain.handle(channel, (_e, ...args) => fn(...args))
  createWindow()
})

app.on('window-all-closed', () => {
  core.close()
  app.quit()
})
