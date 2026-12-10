import { watch as fsWatch, promises as fs, type FSWatcher } from 'fs'
import { createHash } from 'crypto'
import { join } from 'path'
import { syncStatus, type SyncStatus } from './syncstatus'
import { cloudScan, forgetCloudListings } from './cloudfiles'

/** Something worth telling the user about, noticed while the app is open. */
export type SyncEvent =
  | { kind: 'conflicts'; added: number; total: number }
  | { kind: 'conflicts-cleared' }
  | { kind: 'cloud-only'; files: string[] }
  | { kind: 'downloaded'; files: string[] }
  | { kind: 'long-path'; paths: string[] }
  | { kind: 'page-changed'; path: string; live?: boolean } // live: HKB changed it (hant-notidian#86), reload at once
  /** A file that is not a page (a photo, a PDF…) appeared, changed or went away: the folder tree is out of date. */
  | { kind: 'files-changed' }

/** What changed between two status snapshots. */
export function diffStatus(prev: SyncStatus, next: SyncStatus): SyncEvent[] {
  const out: SyncEvent[] = []
  if (next.conflicts > prev.conflicts) out.push({ kind: 'conflicts', added: next.conflicts - prev.conflicts, total: next.conflicts })
  else if (next.conflicts === 0 && prev.conflicts > 0) out.push({ kind: 'conflicts-cleared' })
  const was = new Set(prev.onlineOnly)
  const is = new Set(next.onlineOnly)
  const cloud = next.onlineOnly.filter((f) => !was.has(f))
  const down = prev.onlineOnly.filter((f) => !is.has(f))
  if (cloud.length) out.push({ kind: 'cloud-only', files: cloud })
  if (down.length) out.push({ kind: 'downloaded', files: down })
  const longBefore = new Set(prev.longPaths.map((l) => l.path))
  const longNew = next.longPaths.filter((l) => !longBefore.has(l.path)).map((l) => l.path)
  if (longNew.length) out.push({ kind: 'long-path', paths: longNew })
  return out
}

export interface WatchOptions {
  indexDir: string
  onEvent: (e: SyncEvent) => void
  status?: (root: string, indexDir: string) => Promise<SyncStatus>
  debounceMs?: number
  /** Re-check on a timer too: OneDrive attribute changes do not always raise file events. */
  pollMs?: number
  watch?: typeof fsWatch
}

export interface SyncWatch {
  stop(): void
  /** Run a change the app makes to this page: a file left as the app wrote it is not news. */
  ownWrite<T>(rel: string, write: () => Promise<T>): Promise<T>
  /** Re-read the status now and report differences. */
  check(): Promise<void>
}

export function startSyncWatch(root: string, o: WatchOptions): SyncWatch {
  const status = o.status ?? syncStatus
  const debounce = o.debounceMs ?? 1500
  const own = new Map<string, Promise<string>>() // what each page held after the app's last write
  // a cloud-only file (e.g. inside a renamed folder) is not read just to fingerprint it
  const digest = async (rel: string): Promise<string> =>
    (await cloudScan(root).isCloudOnly(join(root, rel)).catch(() => false))
      ? 'cloud-only'
      : fs.readFile(join(root, rel)).then((b) => createHash('sha1').update(b).digest('hex'), () => 'missing')
  const pages = new Map<string, ReturnType<typeof setTimeout>>()
  let prev: SyncStatus | null = null
  let timer: ReturnType<typeof setTimeout> | undefined
  let filesTimer: ReturnType<typeof setTimeout> | undefined
  const touched = new Set<string>() // files that are not pages, changed since the last files-changed
  let poll: ReturnType<typeof setInterval> | undefined
  let watcher: FSWatcher | undefined
  let stopped = false
  let running: Promise<void> = Promise.resolve()

  const check = (): Promise<void> => {
    running = running.then(async () => {
      if (stopped) return
      try {
        const next = await status(root, o.indexDir)
        if (stopped) return
        if (prev) for (const e of diffStatus(prev, next)) o.onEvent(e)
        prev = next
      } catch { /* the folder may be mid-sync; try again on the next change */ }
    })
    return running
  }
  const later = () => {
    clearTimeout(timer)
    timer = setTimeout(() => void check(), debounce)
  }

  void check() // baseline: nothing is reported for what was already there
  try {
    watcher = (o.watch ?? fsWatch)(root, { recursive: true }, (_type, name) => {
      if (stopped || !name) return
      const rel = String(name).split('\\').join('/')
      if (rel === '.workspace' || rel.startsWith('.workspace/')) return
      // something changed on disk (a new file, OneDrive "free up space"...): cached placeholder listings are stale
      forgetCloudListings()
      later()
      if (!rel.endsWith('.md')) {
        // hidden, or the app's own atomic save in progress (name.<pid>.tmp): nothing for the tree
        if (rel.split('/').some((s) => s.startsWith('.')) || /\.\d+\.tmp$/.test(rel)) return
        touched.add(rel)
        clearTimeout(filesTimer)
        filesTimer = setTimeout(async () => {
          const batch = [...touched]
          touched.clear()
          // the app's own writes (a text file saved, a file created) are no news: only a change from elsewhere is
          for (const r of batch) {
            const mine = own.get(r)
            if (mine && (await mine) === (await digest(r))) continue
            if (!stopped) o.onEvent({ kind: 'files-changed' })
            return
          }
        }, debounce)
        return
      }
      clearTimeout(pages.get(rel))
      pages.set(rel, setTimeout(async () => {
        pages.delete(rel)
        // OneDrive freeing up space (or a cloud-only file changing in the cloud) is not a change to read:
        // looking at its content would download it again
        if (await cloudScan(root).isCloudOnly(join(root, rel)).catch(() => false)) return
        const mine = own.get(rel)
        if (mine && (await mine) === (await digest(rel))) return
        if (stopped) return
        o.onEvent({ kind: 'page-changed', path: rel })
      }, Math.min(debounce, 800)))
    })
    watcher.on('error', () => { /* keep polling */ })
  } catch { /* recursive watching unsupported here: polling only */ }
  if (o.pollMs) poll = setInterval(() => void check(), o.pollMs)

  return {
    stop() {
      stopped = true
      clearTimeout(timer)
      clearTimeout(filesTimer)
      clearInterval(poll)
      pages.forEach(clearTimeout)
      watcher?.close()
    },
    ownWrite(rel, write) {
      const done = write()
      const after = () => digest(rel)
      const mine = done.then(after, after)
      own.set(rel.split('\\').join('/'), mine)
      return mine.then(() => done) // fingerprint taken before the caller moves on
    },
    check
  }
}
