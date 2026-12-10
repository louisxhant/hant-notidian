import type { DbView, Schema } from '../../main/databases'
import { initialQuery, type Filter, type Sort } from '../../main/dbquery'

/**
 * The sorts and filters the user left a view with, per database and view, kept on this machine (the
 * desktop app's storage, or the browser's for the web version). The database's own default is in its
 * schema, so every machine sees it.
 */
const key = (path: string, view: DbView) => `dbquery:${path}:${view}`

export function savedQuery(path: string, view: DbView): unknown {
  try {
    const t = localStorage.getItem(key(path, view))
    return t ? JSON.parse(t) : undefined
  } catch { return undefined }
}

export function saveQuery(path: string, view: DbView, q: { sorts: Sort[]; filters: Filter[] } | null): void {
  try {
    if (q) localStorage.setItem(key(path, view), JSON.stringify(q))
    else localStorage.removeItem(key(path, view))
  } catch { /* storage full or blocked: the view just opens with the default next time */ }
}

/** What the view opens with: the user's saved state, else the database's default for it, else nothing. */
export function startQuery(path: string, view: DbView, schema: Pick<Schema, 'columns' | 'viewDefaults'>): { sorts: Sort[]; filters: Filter[] } {
  return initialQuery(savedQuery(path, view), schema.viewDefaults?.[view], schema.columns)
}
