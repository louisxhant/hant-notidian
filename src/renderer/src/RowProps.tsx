import { useEffect, useRef, useState } from 'react'
import type { Column, Database } from '../../main/databases'
import { tr } from './i18n'
import { PropValue } from './PropValue'

/**
 * Header of a database row opened as a page (Notion-style): a way back to the database and the row's
 * properties. The body below is the row's own .md file, edited like any page.
 */
export function RowProps({ db, id, onBack, onRenamed, beforeChange }: {
  db: string
  id: string
  /** Save the page body still waiting for autosave: a property change can rename the file under it. */
  beforeChange: () => Promise<void>
  onBack: () => void
  /** A "title"-style file name can change when the first text column is edited, so the page has to follow it. */
  onRenamed: (id: string) => void
}) {
  const [data, setData] = useState<Database | null>(null)
  const [err, setErr] = useState('')
  // false once the row page is left (back to the database…): a save finishing later must not reopen it
  const active = useRef(true)
  useEffect(() => { active.current = true; return () => { active.current = false } }, [])

  useEffect(() => {
    let live = true
    window.api.readDatabase(db).then((d) => { if (live) setData(d) }, (e) => { if (live) setErr((e as Error).message) })
    return () => { live = false }
  }, [db, id])

  const row = data?.rows.find((r) => r.id === id)
  // a cell edit or a button press; both can rename the row file
  const change = async (write: () => Promise<string>) => {
    try {
      setErr('')
      await beforeChange()
      const next = await write()
      if (!active.current) return
      if (next !== id) return onRenamed(next)
      const fresh = await window.api.readDatabase(db)
      if (active.current) setData(fresh)
    } catch (e) { setErr((e as Error).message) }
  }

  const field = (c: Column) => (
    <PropValue col={c} value={row?.values[c.id]} db={data!} label={c.name}
      onSave={(v) => void change(() => window.api.updateCell(db, id, c.id, v))}
      onPress={() => void change(() => window.api.pressButton(db, id, c.id))} />
  )

  return (
    <div className="rowprops">
      <button className="link" onClick={onBack}>← {data?.schema.name ?? db.split('/').pop()}</button>
      {row && (
        <dl>
          {data!.schema.columns.filter((c) => !c.hidden).map((c) => (
            <div key={c.id} className="prop"><dt>{c.name}</dt><dd>{field(c)}</dd></div>
          ))}
        </dl>
      )}
      {err && <p role="alert" className="status">{err}</p>}
    </div>
  )
}
