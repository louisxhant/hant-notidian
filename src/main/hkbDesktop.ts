/**
 * HKB as a knowledge base in the desktop app (hant-notidian#102): once the owner signs in on the web, HKB's documents
 * and Tasks show under `HKB/` in whichever workspace is open, read and written in HKB as on the web version
 * (`hkbDocs`, `hkbTasks`, `hkbPages`). Nothing of HKB is written into the workspace folder, so none of it reaches OneDrive.
 */
import { TASKS, MIRROR, httpApi } from '../server/hkb'
import { createDocs, type HkbDocs } from '../server/hkbDocs'
import { createTasks, rowId, tasksHandlers } from '../server/hkbTasks'
import { hkbHandlers } from '../server/hkbPages'
import type { Core, Host } from './core'
import { HKB_ORIGIN, NeedsLogin, login, revoke, tokenSource, type Saved, type TokenStore } from './hkbAuth'

export type HkbState = 'off' | 'connecting' | 'on' | 'expired'
export interface HkbStatus {
  /** False on the web version, where HKB is always there. */
  available: boolean
  state: HkbState
  origin: string
  /** False when this machine cannot encrypt the sign-in: it lasts until the app closes. */
  persistent: boolean
  error?: string
}

export function hkbConnection(core: Core, host: Host, store: TokenStore, opts: { origin?: string; login?: typeof login } = {}) {
  const origin = opts.origin ?? HKB_ORIGIN
  const doLogin = opts.login ?? login
  let state: HkbState = 'off'
  let error = ''
  let docs: HkbDocs | null = null
  let pending: AbortController | null = null
  let plain: Record<string, (...a: any[]) => unknown> = {}

  const tell = () => {
    // the tree, the page list and the databases reload; an open HKB page reloads too
    host.emit('sync:event', { kind: 'files-changed' })
    host.emit('sync:event', { kind: 'page-changed', path: MIRROR })
  }
  const live = (path: string) => host.emit('sync:event', { kind: 'page-changed', path, live: true })

  function detach(): void {
    if (!docs) return
    docs.stop()
    docs = null
    for (const k of Object.keys(core.handlers)) if (!(k in plain)) delete core.handlers[k]
    Object.assign(core.handlers, plain)
  }

  function attach(saved: Saved): void {
    detach()
    plain = { ...core.handlers }
    const token = tokenSource(store, {
      onNeedsLogin: () => {
        detach()
        state = 'expired'
        error = 'Phiên HKB đã hết, hãy đăng nhập lại'
        tell()
      }
    })
    const api = httpApi({ url: saved.origin, token })
    const tasks = createTasks(api, { onChange: (id, body) => live(body ? `${TASKS}/${rowId(id)}.md` : TASKS) })
    docs = createDocs(api, { onChange: (p) => live(`${MIRROR}/${p}`), tasks: tasks.feed })
    docs.start()
    Object.assign(core.handlers, hkbHandlers({ ...core.handlers }, docs))
    Object.assign(core.handlers, tasksHandlers({ ...core.handlers }, tasks, host))
    state = 'on'
    error = ''
  }

  const status = (): HkbStatus => ({ available: true, state, origin, persistent: store.persistent(), ...(error ? { error } : {}) })

  return {
    /** At start: a sign-in saved on this machine connects again (no browser). */
    async resume(): Promise<void> {
      const saved = await store.load().catch(() => null)
      if (saved) attach(saved)
    },
    status,
    async login(): Promise<HkbStatus> {
      pending?.abort()
      const ctl = new AbortController()
      pending = ctl
      state = 'connecting'
      error = ''
      try {
        const saved = await doLogin({ origin, openExternal: (u) => host.openExternal(u), signal: ctl.signal })
        if (pending !== ctl) return status() // cancelled or replaced meanwhile
        await store.save(saved)
        attach(saved)
        tell()
      } catch (e) {
        if (pending === ctl) {
          state = docs ? 'on' : 'off'
          error = (e as Error).message
          if (e instanceof NeedsLogin) error = 'HKB không nhận mã đăng nhập, hãy thử lại'
        }
      } finally {
        if (pending === ctl) pending = null
      }
      return status()
    },
    /** Disconnect: HKB forgets the sign-in, and `HKB/` leaves the workspace. Also cancels a sign-in under way. */
    async logout(): Promise<HkbStatus> {
      pending?.abort()
      pending = null
      const saved = await store.load().catch(() => null)
      const had = !!docs
      detach()
      await store.clear()
      state = 'off'
      error = ''
      if (saved) await revoke(saved)
      if (had) tell()
      return status()
    },
    close(): void { pending?.abort(); detach() }
  }
}
export type HkbConnection = ReturnType<typeof hkbConnection>
