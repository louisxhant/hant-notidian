import { useEffect, useRef } from 'react'

/** A change reported for this database or one of its rows (HKB changed a task, another page edited a row). */
export const touchesDb = (e: unknown, db: string): boolean => {
  const x = e as { kind?: string; path?: unknown }
  return x?.kind === 'page-changed' && typeof x.path === 'string' && (x.path === db || x.path.startsWith(`${db}/`))
}

/** Read the database again when it changes elsewhere (hant-notidian#95): one read for a burst of changes. */
export function useLiveDb(db: string, reload: () => unknown, delayMs = 300): void {
  const latest = useRef(reload)
  latest.current = reload
  useEffect(() => {
    let t: number | undefined
    const off = window.api.onSyncEvent((e) => {
      if (!touchesDb(e, db)) return
      window.clearTimeout(t)
      t = window.setTimeout(() => void Promise.resolve(latest.current()).catch(() => undefined), delayMs)
    })
    return () => { window.clearTimeout(t); off() }
  }, [db, delayMs])
}
