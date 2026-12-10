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
import { createCache } from './hkbCache'

export const HKB_CHANGED = 'HKB_CHANGED'

export interface Change { path: string; version: string | null }
export interface TaskChange { id: number; version: number | null }
export interface ChangesApi {
  changes(after: string | null, waitS: number): Promise<{ cursor: string; docs?: Change[]; tasks?: TaskChange[]; reset?: boolean }>
}
export type DocsApi = Pick<HkbApi, 'index' | 'fetch' | 'saveDoc'> & ChangesApi

/** Another kind of record following the same feed (the tasks, `hkbTasks.ts`). */
export interface FeedPart {
  /** Everything again, from HKB's index. */
  reload(ix: Index): Promise<void>
  apply(news: TaskChange[]): Promise<void>
  /** The first read is over, done or failed: pages open without these records rather than hang. */
  settled(): void
  start(): void
  stop(): void
}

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
const sleep = (ms: number) => new Promise((ok) => setTimeout(ok, ms))

export function createDocs(api: DocsApi, opts: { onChange?: (path: string) => void; log?: (msg: string) => void; retryMs?: number; tasks?: FeedPart } = {}): HkbDocs {
  const log = opts.log ?? ((m: string) => console.log(`[hkb] ${m}`))
  const cache = createCache<string, { body: string; version: string }>({
    fetch: async (paths) => (await api.fetch(paths, [])).docs.map((d) => ({ key: d.path, value: { body: d.body, version: d.version } })),
    onChange: opts.onChange && ((path) => opts.onChange!(path)),
    log,
    retryMs: opts.retryMs
  })
  let readonly = new Set<string>()
  let cursor: string | null = null
  let stopped = true
  let run = 0 // the loop that may go on: a start after a stop never leaves two loops polling
  let firstDone!: () => void
  const first = new Promise<void>((ok) => { firstDone = ok })

  const apply = (docs: Change[]) => cache.apply(docs.map((d) => ({ key: d.path, version: d.version })))
  /** Everything again, from HKB's index: at start, and when the feed cannot say what changed (restored DB). */
  const reload = async () => {
    const ix: Index = await api.index()
    readonly = new Set(ix.readonly)
    const remote = new Set(ix.docs.map((d) => d.path))
    const gone: Change[] = cache.keys().filter((p) => !remote.has(p)).map((path) => ({ path, version: null }))
    await apply([...gone, ...ix.docs])
    await opts.tasks?.reload(ix)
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
          if (r.reset) { cursor = r.cursor; await reload() } else {
            await apply(r.docs ?? [])
            await opts.tasks?.apply(r.tasks ?? [])
            cursor = r.cursor
          }
        }
        delay = opts.retryMs ?? 2000
      } catch (e) {
        log(`lỗi đọc HKB: ${(e as Error).message}`)
        cursor = null // start over: the index tells what changed meanwhile
        firstDone() // pages can open without HKB documents rather than hang
        opts.tasks?.settled()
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
      cache.start()
      opts.tasks?.start()
    },
    stop() {
      stopped = true
      cache.stop()
      opts.tasks?.stop()
    },
    list: () => cache.keys().sort(),
    get: doc,
    async save(path, body, base) {
      if (readonly.has(path)) throw new Error(`${path} chỉ đọc: HKB tự ghi tài liệu này`)
      if (!cache.get(path)) throw new Error(`${path} không còn trên HKB (đã bị xoá hoặc đổi tên ở đó): chép phần cần giữ sang trang khác`)
      // without the version the page was read at, nothing says what this text replaces: never guess
      if (!base) throw new Error(`${HKB_CHANGED}: không biết bản ${path} đang sửa dựa trên version nào`)
      return cache.saving(path, async () => {
        try {
          const r = await api.saveDoc(path, body, base)
          if (r.conflict) {
            await cache.refresh(path, true).catch(() => undefined) // the page then shows what HKB holds now
            throw new Error(`${HKB_CHANGED}: HKB vừa có bản mới của ${path}`)
          }
          cache.set(path, { body, version: r.version! })
          return r.version!
        } catch (e) {
          if (e instanceof Refused && e.status === 403 && e.byHkb && !wrongKey(e)) { readonly.add(path); throw new Error(`${path} chỉ đọc: HKB tự ghi tài liệu này`) }
          throw e
        }
      })
    },
    async create(path, body) {
      if (cache.get(path)) throw new Error(`Đã có tài liệu HKB ${path}`)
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
