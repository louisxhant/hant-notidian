import type { Api } from '../../preload/index'
import { CHANNELS, type Method } from '../../preload/channels'

/** True when the page runs in a browser against the Notidian web server, not inside the desktop app. */
export const isWeb = (): boolean => typeof window !== 'undefined' && !!(window as { notidianWeb?: boolean }).notidianWeb

/** Relative to the page, so the app works under any prefix (HKB serves it at /notes/). */
const at = (path: string): string => new URL(path, document.baseURI).toString()

/** This page's id: the server tells every other open page about the changes it makes. */
const CLIENT = Math.random().toString(36).slice(2) + Date.now().toString(36)

function toBase64(bytes: Uint8Array): string {
  let s = ''
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  return btoa(s)
}

const encodeArg = (a: unknown): unknown =>
  a instanceof ArrayBuffer ? { __bytes: toBase64(new Uint8Array(a)) } : a instanceof Uint8Array ? { __bytes: toBase64(a) } : a

async function reply(r: Response): Promise<unknown> {
  let body: { value?: unknown; error?: string } = {}
  try { body = (await r.json()) as typeof body } catch { /* not JSON: login page, proxy error */ }
  if (r.status === 401 || r.redirected) throw new Error('Phiên đăng nhập đã hết, hãy tải lại trang')
  if (!r.ok) throw new Error(body.error || `Lỗi máy chủ (${r.status})`)
  return body.value
}

export async function call(channel: string, args: unknown[]): Promise<unknown> {
  const r = await fetch(at(`api/${channel}`), {
    method: 'POST',
    credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json', 'X-Notidian-Client': CLIENT },
    body: JSON.stringify({ args: args.map(encodeArg) })
  })
  return reply(r)
}

async function callWithFile(channel: string, args: unknown[], file: File): Promise<unknown> {
  const r = await fetch(at(`api/${channel}`), {
    method: 'POST',
    credentials: 'same-origin',
    headers: {
      'Content-Type': 'application/octet-stream',
      'X-Notidian-Client': CLIENT,
      'X-Notidian-Args': encodeURIComponent(JSON.stringify(args)),
      'X-Notidian-File': encodeURIComponent(file.name)
    },
    body: file
  })
  return reply(r)
}

/** Let the user pick a file; null when the picker is closed without one. */
function pickFile(accept: string): Promise<File | null> {
  return new Promise((done) => {
    const input = document.createElement('input')
    input.type = 'file'
    input.accept = accept
    let settled = false
    const finish = (f: File | null) => { if (!settled) { settled = true; done(f) } }
    input.addEventListener('change', () => finish(input.files?.[0] ?? null))
    input.addEventListener('cancel', () => finish(null))
    input.click()
  })
}

/** A server download link (`download/<token>/<name>`): start it, and show the file name in messages. */
function startDownload<T>(result: T): T {
  const r = result as { file?: unknown } | null
  if (r && typeof r.file === 'string' && r.file.startsWith('download/')) {
    const name = decodeURIComponent(r.file.split('/').pop() ?? '')
    const a = document.createElement('a')
    a.href = at(r.file)
    a.download = name
    a.rel = 'noopener'
    document.body.appendChild(a)
    a.click()
    a.remove()
    return { ...r, file: name } as T
  }
  return result
}

type Listener<T> = (p: T) => void
function events(): { on<T>(name: string, cb: Listener<T>): () => void } {
  let source: EventSource | null = null
  const subs = new Map<string, Set<Listener<unknown>>>()
  return {
    on<T>(name: string, cb: Listener<T>) {
      if (!source) source = new EventSource(at(`events?client=${CLIENT}`), { withCredentials: true })
      let set = subs.get(name)
      if (!set) {
        set = new Set()
        subs.set(name, set)
        const s = set
        source.addEventListener(name, (e) => {
          let data: unknown
          try { data = JSON.parse((e as MessageEvent<string>).data) } catch { return }
          for (const f of s) f(data)
        })
      }
      set.add(cb as Listener<unknown>)
      return () => { set!.delete(cb as Listener<unknown>) }
    }
  }
}

/** `window.api` for the browser: the same methods as the desktop app, over the server's HTTP API. */
export function createWebApi(): Api {
  const api: Record<string, unknown> = {}
  for (const [method, channel] of Object.entries(CHANNELS) as [Method, string][]) api[method] = (...args: unknown[]) => call(channel, args)
  const ev = events()
  const unsupported = (what: string) => async () => { throw new Error(`${what} không dùng được trên bản web`) }

  Object.assign(api, {
    onSyncEvent: (cb: Listener<unknown>) => ev.on('sync:event', cb),
    onImportProgress: (cb: Listener<unknown>) => ev.on('import:progress', cb),
    // the browser opens workspace files itself; there is no file manager on the server
    openFile: async (rel: string) => {
      window.open(at(`files/${rel.split('/').map(encodeURIComponent).join('/')}`), '_blank', 'noopener')
      return ''
    },
    openExternal: async (url: string) => {
      if (!/^https?:\/\//i.test(url)) throw new Error('Chỉ mở được liên kết http/https')
      window.open(url, '_blank', 'noopener')
    },
    reveal: unsupported('Mở trong Explorer'),
    revealDatabase: unsupported('Mở thư mục'),
    revealWorkspace: unsupported('Mở trong Explorer'),
    revealSnapshots: unsupported('Mở thư mục snapshot'),
    exportData: unsupported('Xuất workspace ra thư mục'),
    importData: unsupported('Nhập thư mục Markdown'),
    exportCsv: async (rel: string) => startDownload(await call(CHANNELS.exportCsv, [rel])),
    exportAs: async (scope: unknown, format: unknown) => startDownload(await call(CHANNELS.exportAs, [scope, format])),
    importCsv: async (rel?: string, name?: string) => {
      const f = await pickFile('.csv,.xlsx,text/csv')
      return f ? callWithFile(CHANNELS.importCsv, [rel, name], f) : null
    },
    importFrom: async (kind: 'notion' | 'obsidian') => {
      if (kind !== 'notion') throw new Error('Bản web chỉ nhập được file .zip xuất từ Notion')
      const f = await pickFile('.zip,application/zip')
      return f ? callWithFile(CHANNELS.importFrom, [kind], f) : null
    }
  })
  return api as unknown as Api
}

/** Install the web `window.api` when the page is not inside the desktop app. */
export function installWebApi(): void {
  if ((window as { api?: unknown }).api) return
  ;(window as { notidianWeb?: boolean }).notidianWeb = true
  window.api = createWebApi()
}
