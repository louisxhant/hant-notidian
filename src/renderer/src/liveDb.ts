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

/**
 * Extra values for a new row. A task of HKB is created in HKB at once and cannot be deleted from Notes, so it needs a
 * name first: null when the owner gave none (nothing is created).
 */
export async function newRowValues(db: string, extra: Record<string, unknown> | undefined, ask: () => Promise<string | null>): Promise<Record<string, unknown> | undefined | null> {
  if (db !== 'HKB/Tasks' || String(extra?.['title'] ?? '').trim()) return extra
  const title = (await ask())?.trim()
  return title ? { ...extra, title } : null
}
