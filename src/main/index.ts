import { existsSync } from 'fs'
import { promises as fsp } from 'fs'
import { userInfo } from 'os'
import { join } from 'path'
import { pathToFileURL } from 'url'
import { app, BrowserWindow, dialog, ipcMain, shell, protocol, net, safeStorage } from 'electron'
import { isImage } from './attachments'
import { safeJoin } from './workspace'
import { createCore, type Host } from './core'
import { appendRecent } from './recent'
import { hkbWorkspaces } from './hkbDesktop'

// Pasted/attached images are shown through this scheme (the page itself cannot load file:// URLs).
protocol.registerSchemesAsPrivileged([{ scheme: 'notidian-asset', privileges: { standard: true, secure: true, supportFetchAPI: true } }])

let win: BrowserWindow | null = null

const host: Host = {
  get dataDir() { return join(process.env['LOCALAPPDATA'] ?? app.getPath('userData'), 'notidian') },
  who: () => userInfo().username,
  emit: (channel, payload) => win?.webContents.send(channel, payload),
  async pickFile(title, filters) {
    const r = await (win ? dialog.showOpenDialog(win, { title, properties: ['openFile'], filters }) : dialog.showOpenDialog({ title, properties: ['openFile'], filters }))
    return r.canceled || !r.filePaths[0] ? null : r.filePaths[0]
  },
  async pickFolder(title) {
    // modal to the app window: the renderer covers itself while a workspace is chosen (hant-notidian#106), a dialog
    // that could slip behind the window would leave only that cover on screen
    const opts: Electron.OpenDialogOptions = { title, properties: ['openDirectory', 'createDirectory'] }
    const r = await (win ? dialog.showOpenDialog(win, opts) : dialog.showOpenDialog(opts))
    return r.canceled || !r.filePaths[0] ? null : r.filePaths[0]
  },
  async saveFile(defaultName, data, filters) {
    const opts: Electron.SaveDialogOptions = { title: 'Lưu tệp', defaultPath: defaultName, ...(filters ? { filters } : {}) }
    const r = await (win ? dialog.showSaveDialog(win, opts) : dialog.showSaveDialog(opts))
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
// HKB workspaces (hant-notidian#102, #104): each sign-in is kept encrypted in this machine's data folder
const cipher = {
  // Linux without a keyring falls back to a fixed key ('basic_text'): no real encryption, so nothing is written
  available: () => safeStorage.isEncryptionAvailable() && (process.platform !== 'linux' || safeStorage.getSelectedStorageBackend() !== 'basic_text'),
  encrypt: (t: string) => safeStorage.encryptString(t),
  decrypt: (d: Buffer) => safeStorage.decryptString(d)
}
const hkb = hkbWorkspaces(core, host, { cipher })
host.opened = (ws) => hkb.opened(ws)
core.handlers['hkb:status'] = () => hkb.status()
core.handlers['hkb:add'] = (url: string) => hkb.add(String(url ?? ''))
core.handlers['hkb:login'] = () => hkb.login()
core.handlers['hkb:logout'] = () => hkb.logout()
core.handlers['hkb:cancel'] = () => hkb.cancel()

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

// one app per machine user: two would share the HKB sign-in, and HKB treats a refresh token used twice as stolen
const single = app.requestSingleInstanceLock()
if (!single) app.quit()
app.on('second-instance', () => {
  if (!win) return
  if (win.isMinimized()) win.restore()
  win.focus()
})

app.whenReady().then(async () => {
  if (!single) return
  // the one HKB sign-in of the first desktop version becomes an HKB workspace
  await hkb.migrate(join(host.dataDir, 'hkb-signin.bin'), cipher, (ws) => appendRecent(join(host.dataDir, 'recent.json'), ws)).catch(() => undefined)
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
  // looked up on every call: connecting HKB lays its handlers over the workspace ones (and disconnecting takes them off)
  for (const channel of Object.keys(core.handlers)) {
    ipcMain.handle(channel, (_e, ...args) => {
      const fn = core.handlers[channel]
      if (!fn) throw new Error(`Không có lệnh ${channel}`)
      return fn(...args)
    })
  }
  createWindow()
})

app.on('window-all-closed', () => {
  hkb.close()
  core.close()
  app.quit()
})
