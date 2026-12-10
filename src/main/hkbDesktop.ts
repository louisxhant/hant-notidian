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
  const origin = new URL(opts.origin ?? HKB_ORIGIN).origin
  const doLogin = opts.login ?? login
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
    state = 'on'
    error = ''
  }

  const status = (): HkbStatus => ({ available: true, state, origin, persistent: store.persistent(), ...(error ? { error } : {}) })

  return {
    /** At start: a sign-in saved on this machine connects again (no browser). */
    resume: () => serial(async () => {
      const saved = await store.load().catch(() => null)
      if (saved) attach(saved)
    }),
    status,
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
        if (pending === ctl) {
          pending = null
          state = docs ? 'on' : 'off'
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
          state = docs ? 'on' : 'off'
          error = `Không lưu được đăng nhập HKB: ${(e as Error).message}`
          await revoke(saved)
          return status()
        }
        attach(saved)
        tell()
        if (before && before.refresh !== saved.refresh) await revoke(before) // the sign-in this one replaces
        return status()
      })
    },
    /** Disconnect: HKB forgets the sign-in, and `HKB/` leaves the workspace. Also cancels a sign-in under way. */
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
