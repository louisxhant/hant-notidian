/**
 * HKB as a knowledge base in the desktop app (hant-notidian#102, #104): each HKB, given by the URL the owner types in,
 * is a workspace of its own in the switcher. Once the owner signs in on HKB's web page, its documents and Tasks show
 * under `HKB/` while that workspace is open, read and written in HKB as on the web version (`hkbDocs`, `hkbTasks`,
 * `hkbPages`). The workspace's folder is in this machine's data folder, never in OneDrive.
 */
import { createHash } from 'crypto'
import { promises as fs } from 'fs'
import { basename, dirname, join, resolve } from 'path'
import { TASKS, MIRROR, httpApi } from '../server/hkb'
import { createDocs, type HkbDocs } from '../server/hkbDocs'
import { createTasks, rowId, tasksHandlers } from '../server/hkbTasks'
import { hkbHandlers } from '../server/hkbPages'
import type { Core, Host } from './core'
import { appendRecent } from './recent'
import { NeedsLogin, login, revoke, tokenSource, tokenStore, type Cipher, type Saved, type TokenStore } from './hkbAuth'

export type HkbState = 'off' | 'connecting' | 'on' | 'expired'
export interface HkbStatus {
  /** False on the web version, where HKB is always there. */
  available: boolean
  /** The open workspace is an HKB (desktop): its sign-in is the one described. */
  workspace?: boolean
  state: HkbState
  origin: string
  /** False when this machine cannot encrypt the sign-in: it lasts until the app closes. */
  persistent: boolean
  error?: string
}

/**
 * The origin of the HKB at the address the owner typed: https only (plain http only for this machine, to try a local
 * HKB). A path (`/mcp`, `/notes`) is dropped: HKB answers at its origin.
 */
export function hkbOrigin(input: string): string {
  const text = input.trim()
  if (!text) throw new Error('Nhập địa chỉ HKB')
  let url: URL
  try {
    url = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(text) ? text : `https://${text}`)
  } catch {
    throw new Error('Địa chỉ HKB không hợp lệ')
  }
  const local = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && local)) throw new Error('Địa chỉ HKB phải dùng https://')
  if (url.username || url.password) throw new Error('Địa chỉ HKB không được chứa tên đăng nhập hay mật khẩu')
  return url.origin
}

export function hkbConnection(core: Core, host: Host, store: TokenStore, opts: { origin: string; login?: typeof login; active?: boolean }) {
  const origin = hkbOrigin(opts.origin)
  const doLogin = opts.login ?? login
  /** Its workspace is the open one: only then does `HKB/` show. */
  let active = opts.active ?? true
  let state: HkbState = 'off'
  let error = ''
  let docs: HkbDocs | null = null
  let pending: AbortController | null = null
  let plain: Record<string, (...a: any[]) => unknown> = {}
  /** Bumped on every attach and detach: a feed of an earlier connection that ends late changes nothing. */
  let generation = 0
  /** Login, logout and resume run one at a time: a disconnect never lands between a login's save and its attach. */
  let chain: Promise<unknown> = Promise.resolve()
  const serial = <T>(run: () => Promise<T>): Promise<T> => {
    const next = chain.then(run, run)
    chain = next.catch(() => undefined)
    return next
  }

  const tell = () => {
    // the tree, the page list and the databases reload; an open HKB page reloads too
    host.emit('sync:event', { kind: 'files-changed' })
    host.emit('sync:event', { kind: 'page-changed', path: MIRROR })
  }
  const live = (path: string) => host.emit('sync:event', { kind: 'page-changed', path, live: true })

  // one source for the connection's lifetime: its single refresh at a time holds across reconnects
  let current = 0
  const token = tokenSource(store, {
    onNeedsLogin: () => {
      if (!docs || current !== generation) return // already disconnected, or a sign-in under way
      detach()
      state = 'expired'
      error = 'Phiên HKB đã hết, hãy đăng nhập lại'
      tell()
    }
  })

  function detach(): void {
    generation++
    if (!docs) return
    docs.stop()
    docs = null
    for (const k of Object.keys(core.handlers)) if (!(k in plain)) delete core.handlers[k]
    Object.assign(core.handlers, plain)
  }

  function attach(saved: Saved): void {
    detach()
    state = 'on'
    error = ''
    if (!active) return // signed in; `HKB/` shows once its workspace opens
    current = generation
    plain = { ...core.handlers }
    const mine = generation
    // a late answer of an earlier connection (its long poll outlives stop) must not reach the open pages
    const ours = <A extends unknown[]>(fn: (...a: A) => void) => (...a: A) => { if (mine === generation) fn(...a) }
    const api = httpApi({ url: saved.origin, token })
    const tasks = createTasks(api, { onChange: ours((id: number, body: boolean) => live(body ? `${TASKS}/${rowId(id)}.md` : TASKS)) })
    docs = createDocs(api, { onChange: ours((p: string) => live(`${MIRROR}/${p}`)), tasks: tasks.feed })
    docs.start()
    Object.assign(core.handlers, hkbHandlers({ ...core.handlers }, docs))
    Object.assign(core.handlers, tasksHandlers({ ...core.handlers }, tasks, host))
  }

  const status = (): HkbStatus => ({ available: true, workspace: active, state, origin, persistent: store.persistent(), ...(error ? { error } : {}) })
  /** Its workspace opened: a sign-in saved on this machine connects again (no browser). */
  const enter = () => serial(async () => {
    active = true
    const saved = await store.load().catch(() => null)
    if (saved) attach(saved)
    else if (state === 'on') state = 'off' // signed out meanwhile; 'expired' keeps telling why
  })

  return {
    origin,
    enter,
    resume: enter,
    /** Another workspace opened: `HKB/` goes, the sign-in stays. */
    leave(): void {
      active = false
      detach()
    },
    status,
    /** Stop a sign-in waiting in the browser. */
    cancel(): void { pending?.abort() }, // the sign-in's own ending sets the state
    async login(): Promise<HkbStatus> {
      pending?.abort()
      const ctl = new AbortController()
      pending = ctl
      state = 'connecting'
      error = ''
      let saved: Saved
      try {
        // the browser part runs outside the queue, so Cancel (logout) can stop it
        saved = await doLogin({ origin, openExternal: (u) => host.openExternal(u), signal: ctl.signal })
      } catch (e) {
        const held = !!docs || !!(await store.load().catch(() => null))
        if (pending === ctl) { // still this attempt after the read: a newer one keeps its 'connecting'
          pending = null
          state = held ? 'on' : 'off'
          error = e instanceof NeedsLogin ? 'HKB không nhận mã đăng nhập, hãy thử lại' : (e as Error).message
        }
        return status()
      }
      return serial(async () => {
        if (pending !== ctl) { await revoke(saved); return status() } // cancelled or replaced meanwhile: HKB forgets it
        pending = null
        await token.settle() // a refresh of the old sign-in ends first: it must not overwrite this one
        const before = await store.load().catch(() => null)
        try {
          await store.save(saved)
        } catch (e) {
          state = before ? 'on' : 'off'
          error = `Không lưu được đăng nhập HKB: ${(e as Error).message}`
          await revoke(saved)
          return status()
        }
        attach(saved)
        if (active) tell()
        if (before && before.refresh !== saved.refresh) await revoke(before) // the sign-in this one replaces
        return status()
      })
    },
    /** Disconnect: HKB forgets the sign-in, and `HKB/` goes. Also cancels a sign-in under way. */
    logout(): Promise<HkbStatus> {
      pending?.abort()
      pending = null
      return serial(async () => {
        await token.settle() // its new tokens are the ones to revoke, not the spent ones
        const saved = await store.load().catch(() => null)
        const had = !!docs
        detach()
        await store.clear()
        state = 'off'
        error = ''
        if (saved) await revoke(saved)
        if (had) tell()
        return status()
      })
    },
    close(): void { pending?.abort(); detach() }
  }
}
export type HkbConnection = ReturnType<typeof hkbConnection>

/** Inside an HKB workspace's folder: the address of its HKB. */
const META = join('.workspace', 'hkb.json')

/**
 * The HKB workspaces of this machine (hant-notidian#104): one per HKB address, each with its own sign-in. Opening one
 * shows its HKB; opening any other workspace takes HKB away again.
 */
export function hkbWorkspaces(core: Core, host: Host, opts: { cipher: Cipher; login?: typeof login }) {
  const base = join(host.dataDir, 'hkb')
  const conns = new Map<string, HkbConnection>()
  let current: HkbConnection | null = null
  const id = (origin: string) => createHash('sha1').update(origin).digest('hex').slice(0, 12)
  const dirFor = (origin: string) => join(base, id(origin))
  // one connection per HKB for the app's lifetime: its single refresh at a time holds across workspace switches
  const connFor = (origin: string): HkbConnection => {
    let c = conns.get(origin)
    if (!c) {
      c = hkbConnection(core, host, tokenStore(join(base, `${id(origin)}.signin.bin`), opts.cipher), { origin, login: opts.login, active: false })
      conns.set(origin, c)
    }
    return c
  }

  /** The HKB this workspace folder stands for; null for an ordinary folder. */
  async function originOf(ws: string): Promise<string | null> {
    if (dirname(resolve(ws)) !== resolve(base)) return null
    try {
      const { origin } = JSON.parse(await fs.readFile(join(ws, META), 'utf8')) as { origin?: unknown }
      if (typeof origin !== 'string') return null
      const o = hkbOrigin(origin)
      return basename(resolve(ws)) === id(o) ? o : null // the folder is named after its HKB
    } catch {
      return null
    }
  }

  /** The folder of the workspace for this HKB, made the first time. */
  async function folder(origin: string): Promise<string> {
    const dir = dirFor(origin)
    await fs.mkdir(join(dir, '.workspace'), { recursive: true })
    await fs.writeFile(join(dir, META), JSON.stringify({ origin }, null, 2), 'utf8')
    return dir
  }

  // the switcher names an HKB workspace "HKB" with its address, not by its folder in the data folder
  const locations = core.handlers['workspace:locations']!
  core.handlers['workspace:locations'] = async () => {
    const list = (await locations()) as { path: string; inOneDrive: boolean }[]
    return Promise.all(list.map(async (l) => {
      const origin = await originOf(l.path)
      return origin ? { ...l, hkb: origin } : l
    }))
  }
  // an HKB leaving the list forgets its sign-in on HKB too; its folder is kept
  const remove = core.handlers['workspace:remove']!
  core.handlers['workspace:remove'] = async (ws: string) => {
    const origin = await originOf(ws)
    if (origin) await connFor(origin).logout()
    return remove(ws)
  }

  const none = (): HkbStatus => ({ available: true, workspace: false, state: 'off', origin: '', persistent: opts.cipher.available() })

  return {
    originOf,
    /** A workspace was opened (`Host.opened`): show its HKB, or take the last one's away. */
    async opened(ws: string): Promise<void> {
      const origin = await originOf(ws)
      const next = origin ? connFor(origin) : null
      if (next === current) return
      current?.leave()
      current = next
      if (next) await next.enter()
    },
    status: (): HkbStatus => current?.status() ?? none(),
    /**
     * Add the HKB at this address: sign in on its web page and make its workspace the first time. Returns the
     * workspace folder; the page opens it (`workspace:open`) once it has saved what is open in the current one.
     */
    async add(url: string): Promise<string> {
      const origin = hkbOrigin(url)
      const st = await connFor(origin).login()
      // a cancel or a refusal ends it even where an earlier sign-in is still saved
      if (st.state !== 'on' || st.error) throw new Error(st.error || 'Chưa đăng nhập HKB')
      const dir = await folder(origin)
      // in the switcher from now on, even if the page does not open it now (the owner went on elsewhere)
      await appendRecent(join(host.dataDir, 'recent.json'), dir)
      return dir
    },
    /** Sign the open HKB workspace in again (its session ended). */
    async login(): Promise<HkbStatus> {
      if (!current) throw new Error('Workspace đang mở không phải HKB')
      return current.login()
    },
    /** Disconnect the open HKB workspace: HKB forgets the sign-in; the workspace stays in the list. */
    async logout(): Promise<HkbStatus> {
      return current ? current.logout() : none()
    },
    /** Stop every sign-in waiting in the browser. */
    cancel(): HkbStatus {
      for (const c of conns.values()) c.cancel()
      return current?.status() ?? none()
    },
    /**
     * The sign-in of the first desktop version (#102, one HKB shown in every workspace) becomes an HKB workspace in
     * the list, so the owner does not sign in again.
     */
    async migrate(file: string, cipher: Cipher, remember: (ws: string) => Promise<unknown>): Promise<void> {
      const old = tokenStore(file, cipher)
      // not readable at this start (no keyring yet): left for a later start, never deleted unread
      if (!cipher.available()) return
      const saved = await old.load().catch(() => null)
      if (saved) {
        const origin = hkbOrigin(saved.origin)
        await tokenStore(join(base, `${id(origin)}.signin.bin`), cipher).save({ ...saved, origin })
        await remember(await folder(origin))
      }
      await old.clear().catch(() => undefined) // moved, or not a sign-in this machine can read
    },
    close(): void { for (const c of conns.values()) c.close() }
  }
}
export type HkbWorkspaces = ReturnType<typeof hkbWorkspaces>
