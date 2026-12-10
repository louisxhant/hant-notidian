/**
 * HKB documents read and written in place (hant-notidian#86): HKB's SQLite is the only store. Nothing is written
 * to the workspace; the memory below only answers reads fast and follows HKB's change feed
 * (`/internal/notes/changes`, louisxhant/hant-copy#102), so a document HKB changes (MCP, log_session, its web) shows
 * in an open page within a second or two.
 *
 * A save carries the version the page was opened at: when HKB holds another one, nothing is overwritten
 * (`HKB_CHANGED`), and the page lets the owner choose.
 */
import { Refused, wrongKey, type HkbApi, type Index } from './hkb'

export const HKB_CHANGED = 'HKB_CHANGED'

export interface Change { path: string; version: string | null }
export interface ChangesApi {
  changes(after: string | null, waitS: number): Promise<{ cursor: string; docs?: Change[]; reset?: boolean }>
}
export type DocsApi = Pick<HkbApi, 'index' | 'fetch' | 'saveDoc'> & ChangesApi

export interface HkbDoc { body: string; version: string; readonly: boolean }

export interface HkbDocs {
  /** Resolves once the documents were read the first time (or that failed: then HKB pages are missing for now). */
  ready(): Promise<void>
  start(): void
  stop(): void
  /** Document paths (as HKB names them: `knowledge/index.md`). */
  list(): string[]
  get(path: string): HkbDoc | undefined
  /** Save over the version `base`; returns the new version. Throws `HKB_CHANGED: …` when HKB holds another version. */
  save(path: string, body: string, base: string | null | undefined): Promise<string>
  /** A new document; refused when one exists at that path. */
  create(path: string, body: string): Promise<string>
}

const WAIT_S = 25
const BATCH = 200
const sleep = (ms: number) => new Promise((ok) => setTimeout(ok, ms))

export function createDocs(api: DocsApi, opts: { onChange?: (path: string) => void; log?: (msg: string) => void; retryMs?: number } = {}): HkbDocs {
  const log = opts.log ?? ((m: string) => console.log(`[hkb] ${m}`))
  const changed = (p: string) => opts.onChange?.(p)
  const cache = new Map<string, { body: string; version: string }>()
  let readonly = new Set<string>()
  /** Saves in flight, by path: what the feed fetches meanwhile may be older than what the save puts in the cache. */
  const saving = new Map<string, number>()
  /** Documents whose feed news was set aside for a save in flight: read again once it is done. */
  const recheck = new Set<string>()
  let cursor: string | null = null
  let stopped = true
  let run = 0 // the loop that may go on: a start after a stop never leaves two loops polling
  let firstDone!: () => void
  const first = new Promise<void>((ok) => { firstDone = ok })

  /** Bring these documents to the versions HKB has now (null: gone). */
  const apply = async (docs: Change[]) => {
    const want: string[] = []
    for (const d of docs) {
      if (d.version === null) {
        if (saving.has(d.path)) recheck.add(d.path) // the save may put it back in the cache: read again once it is done
        else if (cache.delete(d.path)) changed(d.path)
        continue
      }
      if (cache.get(d.path)?.version !== d.version) want.push(d.path)
    }
    for (let i = 0; i < want.length; i += BATCH) {
      const batch = want.slice(i, i + BATCH)
      const asked = new Map(batch.map((p) => [p, cache.get(p)?.version]))
      const got = await api.fetch(batch, [])
      // a save of this server's landed while HKB answered (or is still on its way): its version is the newer one, and
      // whatever HKB changed after it is reported by the next poll. So the page that saved never hears its own save.
      const moved = (p: string) => saving.has(p) || cache.get(p)?.version !== asked.get(p)
      const seen = new Set<string>()
      const again: string[] = []
      for (const d of got.docs) {
        seen.add(d.path)
        if (moved(d.path)) { again.push(d.path); continue }
        if (cache.get(d.path)?.version === d.version) continue
        cache.set(d.path, { body: d.body, version: d.version })
        changed(d.path)
      }
      // deleted between the feed and the fetch
      for (const p of batch) if (!seen.has(p)) { if (moved(p)) again.push(p); else if (cache.delete(p)) changed(p) }
      // which of HKB's answer and the save is newer cannot be told from here, and the cursor moves past this news:
      // read those documents again once no save of theirs runs, so a change made right after a save still shows
      for (const p of again) await refresh(p)
    }
  }
  /**
   * What HKB holds now for one document: after a save HKB refused (`own`: that save, still counted in `saving`), or
   * for feed news set aside while a save ran. Overtaken by a save, it leaves the document to that save's re-read.
   */
  const refresh = async (path: string, own = false) => {
    const busy = () => (saving.get(path) ?? 0) > (own ? 1 : 0)
    if (busy()) { recheck.add(path); return }
    const asked = cache.get(path)?.version
    const got = (await api.fetch([path], [])).docs.find((d) => d.path === path)
    if (busy() || cache.get(path)?.version !== asked) { recheck.add(path); return } // a save overtook it
    if (got && cache.get(path)?.version !== got.version) { cache.set(path, { body: got.body, version: got.version }); changed(path) }
    if (!got && cache.delete(path)) changed(path)
  }
  /** Everything again, from HKB's index: at start, and when the feed cannot say what changed (restored DB). */
  const reload = async () => {
    const ix: Index = await api.index()
    readonly = new Set(ix.readonly)
    const remote = new Set(ix.docs.map((d) => d.path))
    const gone: Change[] = [...cache.keys()].filter((p) => !remote.has(p)).map((path) => ({ path, version: null }))
    await apply([...gone, ...ix.docs])
  }

  /** Read a document again after a save, until HKB answers: the feed has moved past the news that asked for it. */
  const retry = new Map<string, ReturnType<typeof setTimeout>>() // one waiting retry per document
  const readAgain = (path: string, delay = opts.retryMs ?? 2000) => {
    clearTimeout(retry.get(path))
    retry.delete(path)
    if (stopped) { recheck.add(path); return } // read at the next start()
    recheck.delete(path)
    void refresh(path).catch((e: Error) => {
      recheck.add(path) // a save ending first, or the next start(), reads it again (and drops this retry)
      if (stopped) return
      log(`lỗi đọc lại ${path}: ${e.message}`)
      clearTimeout(retry.get(path)) // two reads failing together leave one retry, never an untracked one
      const t: ReturnType<typeof setTimeout> = setTimeout(() => {
        if (retry.get(path) === t) retry.delete(path)
        if (!stopped && !saving.has(path)) readAgain(path, Math.min(delay * 2, 30_000))
      }, delay)
      t.unref?.()
      retry.set(path, t)
    })
  }
  const loop = async (me: number) => {
    let delay = opts.retryMs ?? 2000
    const live = () => !stopped && run === me
    while (live()) {
      try {
        if (cursor === null) {
          // the cursor first, then the index: what changes in between is reported by the next poll
          cursor = (await api.changes(null, 0)).cursor
          await reload()
          firstDone()
        } else {
          const r = await api.changes(cursor, WAIT_S)
          if (!live()) break
          if (r.reset) { cursor = r.cursor; await reload() } else { await apply(r.docs ?? []); cursor = r.cursor }
        }
        delay = opts.retryMs ?? 2000
      } catch (e) {
        log(`lỗi đọc HKB: ${(e as Error).message}`)
        cursor = null // start over: the index tells what changed meanwhile
        firstDone() // pages can open without HKB documents rather than hang
        await sleep(delay)
        delay = Math.min(delay * 2, 30_000)
      }
    }
  }

  const doc = (path: string): HkbDoc | undefined => {
    const d = cache.get(path)
    return d && { ...d, readonly: readonly.has(path) }
  }

  return {
    ready: () => first,
    start() {
      if (!stopped) return
      stopped = false
      void loop(++run)
      for (const p of [...recheck]) if (!saving.has(p)) readAgain(p) // left over from before a stop()
    },
    stop() {
      stopped = true
      for (const t of retry.values()) clearTimeout(t)
      retry.clear()
    },
    list: () => [...cache.keys()].sort(),
    get: doc,
    async save(path, body, base) {
      if (readonly.has(path)) throw new Error(`${path} chỉ đọc: HKB tự ghi tài liệu này`)
      if (!cache.has(path)) throw new Error(`${path} không còn trên HKB (đã bị xoá hoặc đổi tên ở đó): chép phần cần giữ sang trang khác`)
      // without the version the page was read at, nothing says what this text replaces: never guess
      if (!base) throw new Error(`${HKB_CHANGED}: không biết bản ${path} đang sửa dựa trên version nào`)
      saving.set(path, (saving.get(path) ?? 0) + 1)
      try {
        const r = await api.saveDoc(path, body, base)
        if (r.conflict) {
          await refresh(path, true).catch(() => undefined) // the page then shows what HKB holds now
          throw new Error(`${HKB_CHANGED}: HKB vừa có bản mới của ${path}`)
        }
        cache.set(path, { body, version: r.version! })
        return r.version!
      } catch (e) {
        if (e instanceof Refused && e.status === 403 && e.byHkb && !wrongKey(e)) { readonly.add(path); throw new Error(`${path} chỉ đọc: HKB tự ghi tài liệu này`) }
        throw e
      } finally {
        const n = (saving.get(path) ?? 1) - 1
        if (n > 0) saving.set(path, n)
        else {
          saving.delete(path)
          if (recheck.has(path)) readAgain(path)
        }
      }
    },
    async create(path, body) {
      if (cache.has(path)) throw new Error(`Đã có tài liệu HKB ${path}`)
      const r = await api.saveDoc(path, body, null)
      if (r.conflict || !r.version) throw new Error(`Đã có tài liệu HKB ${path}`)
      cache.set(path, { body, version: r.version })
      return r.version
    }
  }
}

/** The document a workspace path names, or null: pages under `HKB/` except the Tasks database and old conflicts. */
export function docPath(rel: string): string | null {
  if (!rel.startsWith('HKB/') || !rel.endsWith('.md')) return null
  if (rel.startsWith('HKB/Tasks/') || rel.startsWith('HKB/Xung đột/')) return null
  return rel.slice(4)
}

/** A name HKB accepts for a new document (ASCII letters, digits, `-`, `_`, `.`), from what the owner typed. */
export function slugName(name: string): string {
  const s = name
    .replace(/\.md$/i, '')
    .replace(/[đĐ]/g, 'd')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, '-')
    .replace(/\.{2,}/g, '.') // HKB refuses '..' anywhere in a path
    .replace(/^[^a-z0-9]+|-+$/g, '')
  return (s || 'trang-moi').slice(0, 80)
}
