/**
 * Database changes made in one part of the window (a row page, a table) that other parts showing the
 * same database (the table, an inline view in a page) should show at once without reloading.
 */
export interface CellChange { path: string; id: string; column: string; value: unknown }
/** `source` is whoever made the change, so it can skip its own event. */
type Listener = (e: { path: string; cell?: CellChange; source?: unknown }) => void

const listeners = new Set<Listener>()

/** A cell changed (`cell`), or anything else in the database (schema, rows added, saved). */
export function dbChanged(path: string, cell?: CellChange, source?: unknown): void {
  for (const l of [...listeners]) l({ path, cell, source })
}

export function onDbChange(l: Listener): () => void {
  listeners.add(l)
  return () => { listeners.delete(l) }
}

/** The rows with one cell set to a new value (the screen shows it before the file is written). */
export function withCell<R extends { id: string; values: Record<string, unknown> }>(rows: R[], id: string, column: string, value: unknown): R[] {
  return rows.map((r) => (r.id === id ? { ...r, values: { ...r.values, [column]: value } } : r))
}
