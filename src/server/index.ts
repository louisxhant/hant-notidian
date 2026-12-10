/**
 * Notidian web server: the desktop app's workspace code behind a small HTTP API, plus the web build of the page.
 * It listens on localhost only and trusts whoever reaches it, so it must sit behind a proxy that logs the
 * owner in (HKB's /notes). Configuration: see `serverConfig`.
 */
import { AsyncLocalStorage } from 'async_hooks'
import { randomBytes, timingSafeEqual } from 'crypto'
import { createReadStream, promises as fsp } from 'fs'
import { createServer, type IncomingMessage, type ServerResponse, type Server } from 'http'
import { homedir, userInfo } from 'os'
import { extname, join, resolve, sep } from 'path'
import { createCore, type Core, type Host } from '../main/core'
import { safeJoin } from '../main/workspace'
import { realInside, appDataRefused } from '../main/files'
import { httpApi, MIRROR, TASKS } from './hkb'
import { createDocs, docPath, type HkbDocs } from './hkbDocs'
import { createTasks, rowId, taskPath, tasksHandlers, type HkbTasks } from './hkbTasks'
import { hkbHandlers, moveOldCopies } from './hkbPages'

export interface ServerConfig {
  workspace: string
  dataDir: string
  webDir: string
  host: string
  port: number
  /** Name written on comments. */
  user: string
  /** When set, every request must carry it in `X-Notidian-Key` (the proxy adds it). */
  key?: string
  /** HKB, whose documents and tasks show under `HKB/`; off when unset. */
  hkb?: { url: string; host?: string; key: string }
  /** Largest request body (uploads: CSV, Notion zip, attachments). */
  maxBody: number
}

export function serverConfig(env: Record<string, string | undefined> = process.env, here = __dirname): ServerConfig {
  const workspace = env['NOTIDIAN_WORKSPACE']
  if (!workspace) throw new Error('NOTIDIAN_WORKSPACE chưa được đặt')
  return {
    workspace: resolve(workspace),
    dataDir: resolve(env['NOTIDIAN_DATA'] || join(homedir(), '.local', 'share', 'notidian')),
    webDir: resolve(env['NOTIDIAN_WEB'] || join(here, '..', 'web')),
    host: env['NOTIDIAN_HOST'] || '127.0.0.1',
    port: Number(env['NOTIDIAN_PORT'] || 8744),
    user: env['NOTIDIAN_USER'] || userInfo().username,
    ...(env['NOTIDIAN_KEY'] ? { key: env['NOTIDIAN_KEY'] } : {}),
    ...(env['NOTIDIAN_HKB_URL'] && (env['NOTIDIAN_HKB_KEY'] || env['NOTIDIAN_KEY'])
      ? { hkb: { url: env['NOTIDIAN_HKB_URL'], ...(env['NOTIDIAN_HKB_HOST'] ? { host: env['NOTIDIAN_HKB_HOST'] } : {}), key: (env['NOTIDIAN_HKB_KEY'] || env['NOTIDIAN_KEY'])! } }
      : {}),
    maxBody: Number(env['NOTIDIAN_MAX_BODY_MB'] || 200) * 1024 * 1024
  }
}

const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png',
  '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp', '.woff2': 'font/woff2',
  '.woff': 'font/woff', '.ttf': 'font/ttf', '.ico': 'image/x-icon', '.pdf': 'application/pdf', '.txt': 'text/plain; charset=utf-8',
  '.csv': 'text/csv; charset=utf-8', '.zip': 'application/zip', '.md': 'text/markdown; charset=utf-8',
  '.mp3': 'audio/mpeg', '.wav': 'audio/wav', '.ogg': 'audio/ogg', '.m4a': 'audio/mp4', '.mp4': 'video/mp4', '.webm': 'video/webm', '.mov': 'video/quicktime'
}
/** Workspace files the page may load or download: any file outside hidden folders (.workspace, .git…). */
const SERVABLE = (rel: string) => { try { appDataRefused(rel); return !rel.split('/').some((p) => !p || p === '.' || p === '..') } catch { return false } }
/** Shown in the browser's own viewer; every other file is downloaded (sandboxed either way). */
const INLINE = /\.(png|jpe?g|gif|webp|svg|pdf|txt|mp3|wav|ogg|m4a|mp4|webm|mov)$/i
const DOWNLOAD_TTL = 10 * 60_000
/** Channels that only read: every other channel may change the workspace, and other open pages are told. */
const READS = new Set([
  'workspace:current', 'workspace:recent', 'workspace:locations', 'workspace:oneDriveFolders', 'links:pages', 'links:backlinks',
  'pages:list', 'files:list', 'files:kind', 'files:readText', 'pages:read', 'pages:readRaw', 'trash:list', 'history:list', 'history:read', 'sync:onedrive', 'sync:status',
  'conflicts:list', 'db:list', 'db:read', 'db:validate', 'db:templates', 'db:exportCsv', 'search:query', 'keymap:read',
  'config:read', 'snapshot:list', 'export:run', 'comments:who', 'comments:list', 'shell:openExternal', 'shell:openFile',
  'shell:reveal', 'workspace:reveal', 'db:reveal', 'snapshot:reveal'
])

/** The page a write touched, for the change notice other open pages get. */
export function changedPath(channel: string, args: unknown[]): string | null {
  if (READS.has(channel)) return null
  const [first, second] = args
  if (typeof first !== 'string') return ''
  // a property of an HKB task: its page text did not change (the other pages' tables follow the database)
  if (channel === 'db:updateCell' && first === TASKS) return TASKS
  if (channel === 'db:updateCell' || channel === 'db:pressButton' || channel === 'db:deleteRow') return typeof second === 'string' ? `${first}/${second}.md` : first
  return first
}

/** A single `bytes=` range of a file of `size` bytes; undefined when absent or not understood (whole file), 'bad' when unsatisfiable. */
export function byteRange(header: string | undefined, size: number): { start: number; end: number } | 'bad' | undefined {
  const m = header ? /^bytes=(\d*)-(\d*)$/.exec(header.trim()) : null
  if (!m || (!m[1] && !m[2]) || size === 0) return undefined // an empty file: the whole (empty) file, never a 416
  let start: number, end: number
  if (!m[1]) { start = Math.max(0, size - Number(m[2])); end = size - 1 } // last N bytes
  else { start = Number(m[1]); end = m[2] ? Math.min(Number(m[2]), size - 1) : size - 1 }
  if (start > end || start >= size) return 'bad'
  return { start, end }
}

/** Turn `{ "__bytes": "<base64>" }` arguments (attachments) back into bytes. */
export function reviveArgs(args: unknown[]): unknown[] {
  return args.map((a) => (a && typeof a === 'object' && typeof (a as { __bytes?: unknown }).__bytes === 'string' ? new Uint8Array(Buffer.from((a as { __bytes: string }).__bytes, 'base64')) : a))
}

const contentDisposition = (kind: 'inline' | 'attachment', name: string) =>
  `${kind}; filename="${name.replace(/[^\x20-\x7e]|["\\]/g, '_')}"; filename*=UTF-8''${encodeURIComponent(name)}`

export interface WebServer {
  server: Server
  core: Core
  /** HKB documents, read and written in HKB (hant-notidian#86); null without HKB. */
  docs: HkbDocs | null
  /** HKB tasks, read and written in HKB (hant-notidian#95); null without HKB. */
  tasks: HkbTasks | null
  /** Address the server listens on, once started. */
  url(): string
  close(): Promise<void>
}

export async function startServer(cfg: ServerConfig): Promise<WebServer> {
  await fsp.mkdir(cfg.dataDir, { recursive: true })
  const st = await fsp.stat(cfg.workspace).catch(() => null)
  if (!st?.isDirectory()) throw new Error(`Workspace không tồn tại: ${cfg.workspace}`)
  const uploads = join(cfg.dataDir, 'uploads')
  await fsp.mkdir(uploads, { recursive: true })

  const upload = new AsyncLocalStorage<{ file?: string }>()
  const downloads = new Map<string, { name: string; data: Buffer; until: number }>()
  const listeners = new Map<ServerResponse, string>() // open event streams and the page (client id) of each
  const notOnWeb = (what: string) => () => { throw new Error(`${what} không dùng được trên bản web`) }

  const host: Host = {
    dataDir: cfg.dataDir,
    fixedWorkspace: true,
    who: () => cfg.user,
    emit(channel, payload) {
      const msg = `event: ${channel}\ndata: ${JSON.stringify(payload)}\n\n`
      for (const res of listeners.keys()) res.write(msg)
    },
    // the page uploads the file with the request; there is no dialog on the server
    pickFile: async () => upload.getStore()?.file ?? null,
    pickFolder: notOnWeb('Chọn thư mục') as Host['pickFolder'],
    async saveFile(name, data) {
      const now = Date.now()
      const token = randomBytes(18).toString('base64url')
      downloads.set(token, { name, data: Buffer.isBuffer(data) ? data : Buffer.from(data, 'utf8'), until: now + DOWNLOAD_TTL })
      return `download/${token}/${encodeURIComponent(name)}`
    },
    openPath: notOnWeb('Mở bằng ứng dụng trên máy') as Host['openPath'],
    showItem: notOnWeb('Mở trong Explorer'),
    openExternal: notOnWeb('Mở liên kết từ server') as Host['openExternal']
  }
  // the copies of HKB documents (before hant-notidian#86) and tasks (before #95) leave the workspace (kept in the data
  // folder) before it opens
  if (cfg.hkb) {
    const moved = await moveOldCopies(cfg.workspace, cfg.dataDir, httpApi(cfg.hkb)).catch((e) => { console.error(`[hkb] không chuyển được bản sao cũ: ${(e as Error).message}`); return null })
    if (moved) console.log(`[hkb] bản sao HKB cũ đã chuyển vào ${moved.to}; tài liệu đã gửi về HKB: ${moved.pushed.length}; không gửi được (chỉ còn trong bản đã chuyển): ${moved.kept.join(', ') || 'không có'}${moved.tasks ? `; task đã gửi về HKB: ${moved.tasks.pushed}, xung đột: ${moved.tasks.conflicts}` : ''}`)
  }
  const core = createCore(host)
  await core.open(cfg.workspace, { remember: false })
  // a download nobody fetched must not stay in memory
  const sweep = setInterval(() => {
    const now = Date.now()
    for (const [k, v] of downloads) if (v.until < now) downloads.delete(k)
  }, 60_000)
  sweep.unref()

  let docs: HkbDocs | null = null
  let tasks: HkbTasks | null = null
  if (cfg.hkb) {
    const hkbApi = httpApi(cfg.hkb)
    // a document or task HKB changed: open pages and tables showing it reload (or warn, with an edit not saved yet)
    const live = (path: string) => host.emit('sync:event', { kind: 'page-changed', path, live: true })
    // only the properties changed: the table and row headers reload (they follow the database), the page text stays
    // and no "HKB changed this page" warning shows over an edit, since saving it is not a conflict
    tasks = createTasks(hkbApi, { onChange: (id, body) => live(body ? `${TASKS}/${rowId(id)}.md` : TASKS) })
    docs = createDocs(hkbApi, { onChange: (p) => live(`${MIRROR}/${p}`), tasks: tasks.feed })
    docs.start()
    Object.assign(core.handlers, hkbHandlers({ ...core.handlers }, docs))
    Object.assign(core.handlers, tasksHandlers({ ...core.handlers }, tasks, host))
  }

  /**
   * One server serves every open page, and the watcher does not report the app's own writes: tell the other pages
   * (not the one that wrote) so they refresh and warn before overwriting.
   */
  const tellOthers = (from: string, path: string) => {
    // an HKB document saved from one page: the others reload it as they do for a change made in HKB
    const msg = `event: sync:event\ndata: ${JSON.stringify({ kind: 'page-changed', path, ...((docs && docPath(path) !== null) || (tasks && taskPath(path) !== null) ? { live: true } : {}) })}\n\n`
    for (const [res, client] of listeners) if (!from || client !== from) res.write(msg)
  }

  const keyOk = (req: IncomingMessage): boolean => {
    if (!cfg.key) return true
    const got = Buffer.from(String(req.headers['x-notidian-key'] ?? ''))
    const want = Buffer.from(cfg.key)
    return got.length === want.length && timingSafeEqual(got, want)
  }

  const send = (res: ServerResponse, status: number, body: unknown, headers: Record<string, string> = {}) => {
    const text = JSON.stringify(body)
    res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...headers })
    res.end(text)
  }

  const readBody = (req: IncomingMessage): Promise<Buffer> => new Promise((ok, fail) => {
    const parts: Buffer[] = []
    let size = 0
    req.on('data', (c: Buffer) => {
      size += c.length
      if (size > cfg.maxBody) { fail(Object.assign(new Error('Tệp quá lớn'), { status: 413 })); req.destroy(); return }
      parts.push(c)
    })
    req.on('end', () => ok(Buffer.concat(parts)))
    req.on('error', fail)
  })

  /**
   * Every open page shares this server: changes run one at a time, so two pages saving at once cannot interleave
   * read-modify-write steps or temporary files. Reads do not wait.
   */
  let queue: Promise<unknown> = Promise.resolve()
  const serial = <T>(run: () => Promise<T>): Promise<T> => {
    const next = queue.then(run, run)
    queue = next.catch(() => undefined)
    return next
  }

  async function api(req: IncomingMessage, res: ServerResponse, channel: string): Promise<void> {
    const fn = core.handlers[channel]
    if (!fn) return send(res, 404, { error: 'Không có lệnh này' })
    const type = String(req.headers['content-type'] ?? '').split(';')[0].trim().toLowerCase()
    // only these types: a cross-site form cannot send them without a CORS preflight, which is never answered
    if (type !== 'application/json' && type !== 'application/octet-stream') return send(res, 415, { error: 'Sai Content-Type' })
    let args: unknown[]
    let file: string | undefined
    try {
      const body = await readBody(req)
      if (type === 'application/json') {
        args = reviveArgs((JSON.parse(body.toString('utf8') || '{}') as { args?: unknown[] }).args ?? [])
      } else {
        args = JSON.parse(decodeURIComponent(String(req.headers['x-notidian-args'] ?? '%5B%5D'))) as unknown[]
        const name = decodeURIComponent(String(req.headers['x-notidian-file'] ?? 'upload')).replace(/[\\/]/g, '_').slice(-120) || 'upload'
        file = join(uploads, `${randomBytes(9).toString('hex')}-${name}`)
        await fsp.writeFile(file, body)
      }
      if (!Array.isArray(args)) throw new Error('Tham số không hợp lệ')
    } catch (e) {
      return send(res, (e as { status?: number }).status ?? 400, { error: (e as Error).message })
    }
    try {
      const run = () => upload.run({ ...(file ? { file } : {}) }, async () => fn(...args))
      const value = await (changedPath(channel, args) === null ? run() : serial(run))
      send(res, 200, { value: value === undefined ? null : value })
      const changed = changedPath(channel, args)
      if (changed !== null) tellOthers(String(req.headers['x-notidian-client'] ?? ''), changed)
    } catch (e) {
      send(res, 500, { error: (e as Error).message || String(e) })
    } finally {
      if (file) await fsp.rm(file, { force: true })
    }
  }

  async function serveFile(res: ServerResponse, abs: string, opts: { download?: string; workspace?: boolean; range?: string } = {}): Promise<void> {
    const st = await fsp.stat(abs).catch(() => null)
    if (!st?.isFile()) { res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }); res.end('Not found'); return }
    const headers: Record<string, string> = {
      'Content-Type': TYPES[extname(abs).toLowerCase()] ?? 'application/octet-stream',
      'Content-Length': String(st.size),
      'X-Content-Type-Options': 'nosniff'
    }
    if (opts.workspace) {
      // user content on the owner's origin: never let it run script (an .svg opened directly could)
      headers['Content-Security-Policy'] = "default-src 'none'; img-src 'self' data:; media-src 'self'; style-src 'unsafe-inline'; sandbox"
      headers['Cache-Control'] = 'private, no-cache'
    } else {
      headers['Cache-Control'] = /\/assets\//.test(abs.split(sep).join('/')) ? 'public, max-age=31536000, immutable' : 'no-cache'
    }
    if (opts.download) headers['Content-Disposition'] = contentDisposition('attachment', opts.download)
    // one byte range (audio/video seek; Safari plays mp4 only with ranges)
    let span: { start: number; end: number } | undefined
    if (opts.workspace) {
      headers['Accept-Ranges'] = 'bytes'
      const r = byteRange(opts.range, st.size)
      if (r === 'bad') {
        res.writeHead(416, { 'Content-Range': `bytes */${st.size}` })
        res.end()
        return
      }
      if (r) {
        span = r
        headers['Content-Range'] = `bytes ${r.start}-${r.end}/${st.size}`
        headers['Content-Length'] = String(r.end - r.start + 1)
      }
    }
    res.writeHead(span ? 206 : 200, headers)
    // the file can vanish or fail after stat: end this response, never the server
    const stream = createReadStream(abs, span)
    stream.on('error', () => res.destroy())
    stream.pipe(res)
  }

  async function handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    if (!keyOk(req)) return send(res, 403, { error: 'Forbidden' })
    const url = new URL(req.url ?? '/', 'http://localhost')
    let path: string
    try { path = decodeURIComponent(url.pathname) } catch { return send(res, 400, { error: 'Bad path' }) }

    if (path.startsWith('/api/')) {
      if (req.method !== 'POST') return send(res, 405, { error: 'POST only' }, { Allow: 'POST' })
      return api(req, res, path.slice(5))
    }
    if (req.method !== 'GET' && req.method !== 'HEAD') return send(res, 405, { error: 'GET only' }, { Allow: 'GET' })
    if (path === '/health') return send(res, 200, { ok: true })
    if (path === '/events') {
      res.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-store', 'X-Accel-Buffering': 'no' })
      res.write(': ok\n\n')
      listeners.set(res, url.searchParams.get('client') ?? '')
      const ping = setInterval(() => res.write(': ping\n\n'), 25_000)
      req.on('close', () => { clearInterval(ping); listeners.delete(res) })
      return
    }
    if (path.startsWith('/files/')) {
      const rel = path.slice(7)
      if (!SERVABLE(rel)) return send(res, 403, { error: 'Không mở loại tệp này' })
      let abs: string
      try { abs = safeJoin(cfg.workspace, rel) } catch { return send(res, 403, { error: 'Forbidden' }) }
      // a link inside the workspace must not reach a file outside it (the same check as the text editor's)
      if (!(await fsp.stat(abs).catch(() => null))) return send(res, 404, { error: 'Not found' })
      if (!(await realInside(cfg.workspace, rel, true).then(() => true, () => false))) return send(res, 403, { error: 'Forbidden' })
      return serveFile(res, abs, { workspace: true, range: typeof req.headers.range === 'string' ? req.headers.range : undefined, ...(INLINE.test(rel) ? {} : { download: rel.split('/').pop()! }) })
    }
    const dl = /^\/download\/([\w-]+)\//.exec(path)
    if (dl) {
      const hit = downloads.get(dl[1])
      downloads.delete(dl[1])
      if (!hit || hit.until < Date.now()) return send(res, 404, { error: 'Liên kết tải đã hết hạn' })
      res.writeHead(200, {
        'Content-Type': 'application/octet-stream', 'Content-Length': String(hit.data.length), 'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff', 'Content-Disposition': contentDisposition('attachment', hit.name)
      })
      res.end(hit.data)
      return
    }
    // the page itself: files of the web build, anything else is the app (index.html)
    const rel = path.replace(/^\/+/, '')
    let abs = join(cfg.webDir, 'index.html')
    if (rel) {
      try {
        const cand = safeJoin(cfg.webDir, rel)
        if ((await fsp.stat(cand).catch(() => null))?.isFile()) abs = cand
      } catch { /* outside the build: serve the app */ }
    }
    return serveFile(res, abs)
  }

  const server = createServer((req, res) => {
    handle(req, res).catch((e) => {
      if (!res.headersSent) send(res, 500, { error: (e as Error).message })
      else res.end()
    })
  })
  await new Promise<void>((ok, fail) => { server.once('error', fail); server.listen(cfg.port, cfg.host, () => ok()) })
  return {
    server,
    core,
    docs,
    tasks,
    url() {
      const a = server.address()
      return typeof a === 'object' && a ? `http://${cfg.host}:${a.port}` : ''
    },
    async close() {
      clearInterval(sweep)
      docs?.stop()
      for (const r of listeners.keys()) r.end()
      core.close()
      await new Promise<void>((ok) => server.close(() => ok()))
    }
  }
}

// started directly (node out/server/index.js), not imported by a test
if (process.argv[1] && /server[\\/]index\.[cm]?js$/.test(process.argv[1])) {
  const cfg = serverConfig()
  startServer(cfg).then((s) => {
    console.log(`Notidian web: ${s.url()} (workspace ${cfg.workspace})`)
    const stop = () => { void s.close().then(() => process.exit(0)) }
    process.on('SIGTERM', stop)
    process.on('SIGINT', stop)
  }, (e) => {
    console.error((e as Error).message)
    process.exit(1)
  })
}
