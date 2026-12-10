import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { useLiveDb } from './liveDb'
import type { Column, Database } from '../../main/databases'
import { tr } from './i18n'
import { PropValue } from './PropValue'
import { addOptionTo } from './OptionPicker'
import { PropertyMenu, AddPropertyMenu, propIcon } from './PropertyMenu'
import { hiddenInPage } from '../../main/dbquery'
import { dbChanged, onDbChange, withCell } from './dbEvents'

/**
 * Header of a database row opened as a page, laid out like Notion: the way back to the database,
 * the row's icon, its title in large type (the first text property) and the other properties as a
 * list — name on the left (click it for the property menu), value on the right. The body below is
 * the row's own .md file, edited like any page.
 */
export function RowProps({ db, id, icon, onBack, onRenamed, beforeChange }: {
  db: string
  id: string
  /** The row's icon button, shown above the title. */
  icon?: ReactNode
  /** Save the page body still waiting for autosave: a property change can rename the file under it. */
  beforeChange: () => Promise<void>
  onBack: () => void
  /** A "title"-style file name can change when the title is edited, so the page has to follow it. */
  onRenamed: (id: string) => void
}) {
  const [data, setData] = useState<Database | null>(null)
  const [err, setErr] = useState('')
  const [showHidden, setShowHidden] = useState(false)
  const [menu, setMenu] = useState<{ x: number; y: number; col: Column } | null>(null)
  const [adding, setAdding] = useState<{ x: number; y: number } | null>(null)
  // false once the row page is left (back to the database…): a save finishing later must not reopen it
  const active = useRef(true)
  useEffect(() => { active.current = true; return () => { active.current = false } }, [])

  const reload = useCallback(async () => {
    const fresh = await window.api.readDatabase(db)
    if (active.current) setData(fresh)
  }, [db])
  useEffect(() => { reload().catch((e) => setErr((e as Error).message)) }, [reload, id])
  // the same database changed elsewhere in the window (an inline view, another row): show it
  const self = useRef({})
  useEffect(() => onDbChange((e) => {
    if (e.path !== db || e.source === self.current) return
    if (e.cell) { const c = e.cell; setData((d) => (d ? { ...d, rows: withCell(d.rows, c.id, c.column, c.value) } : d)) }
    else void reload().catch(() => undefined)
  }), [db, reload])
  useLiveDb(db, reload)

  const row = data?.rows.find((r) => r.id === id)
  // a cell edit or a button press; both can rename the row file. A cell edit shows at once (here and in
  // any open view of the database) and is written behind it; a failed write puts the old value back.
  const change = async (write: () => Promise<string>, cell?: { column: string; value: unknown }) => {
    if (cell) {
      setData((d) => (d ? { ...d, rows: withCell(d.rows, id, cell.column, cell.value) } : d))
      dbChanged(db, { path: db, id, ...cell }, self.current)
    }
    try {
      setErr('')
      await beforeChange()
      const next = await write()
      dbChanged(db, undefined, self.current)
      if (!active.current) return
      if (next !== id) return onRenamed(next)
      await reload()
    } catch (e) {
      const msg = (e as Error).message.replace(/^Error invoking remote method '[^']+': (?:Error: )?/, '')
      setErr(cell ? tr('Không lưu được: {msg}', { msg }) : msg)
      if (cell) { dbChanged(db); if (active.current) await reload().catch(() => undefined) }
    }
  }

  const columns = data?.schema.columns ?? []
  const titleCol = columns.find((c) => c.type === 'text')
  const props = columns.filter((c) => c !== titleCol)
  const shown = props.filter((c) => !hiddenInPage(c) || showHidden)
  const hiddenCount = props.filter((c) => hiddenInPage(c)).length
  const title = String(row?.values[titleCol?.id ?? ''] ?? '')

  return (
    <div className="rowprops">
      <button className="link crumb" onClick={onBack}>
        <span aria-hidden="true">{data?.schema.icon || '▦'}</span> {data?.schema.name ?? db.split('/').pop()} <span aria-hidden="true">/</span>
      </button>
      {icon}
      {row && titleCol && (
        <textarea
          className="rowtitle"
          rows={1}
          aria-label={titleCol.name}
          placeholder={tr('Không có tiêu đề')}
          defaultValue={title}
          key={`${id}:${title}`}
          onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); e.currentTarget.blur() } }}
          onBlur={(e) => { const v = e.target.value.replace(/\s*\n\s*/g, ' ').trim(); if (v !== title) void change(() => window.api.updateCell(db, id, titleCol.id, v), { column: titleCol.id, value: v }) }}
        />
      )}
      {row && (
        <div className="proplist" role="list">
          {shown.map((c) => (
            <div key={c.id} className={'prop' + (hiddenInPage(c) ? ' hidden' : '')} role="listitem">
              <button className="propname" title={tr('Tuỳ chọn thuộc tính')} onClick={(e) => { const r = e.currentTarget.getBoundingClientRect(); setMenu({ x: r.left, y: r.bottom + 4, col: c }) }}
                onContextMenu={(e) => { e.preventDefault(); setMenu({ x: e.clientX, y: e.clientY, col: c }) }}>
                <span className="propicon" aria-hidden="true">{propIcon(c)}</span>
                <span className="proplabel">{c.name}</span>
              </button>
              <div className="propval">
                <PropValue col={c} value={row.values[c.id]} db={data!} label={c.name} wrap
                  onAddOption={(o) => addOptionTo(db, columns, c, o)} onEditProp={(x, y) => setMenu({ x, y, col: c })}
                  onSave={(v) => void change(() => window.api.updateCell(db, id, c.id, v), { column: c.id, value: v })}
                  onPress={() => void change(() => window.api.pressButton(db, id, c.id))} />
              </div>
            </div>
          ))}
          {hiddenCount > 0 && (
            <button className="propmore" onClick={() => setShowHidden(!showHidden)}>
              {showHidden ? tr('Ẩn {n} thuộc tính ẩn', { n: hiddenCount }) : tr('{n} thuộc tính đang ẩn', { n: hiddenCount })}
            </button>
          )}
          {db !== 'HKB/Tasks' && ( // HKB owns the columns of its tasks
            <button className="propmore" onClick={(e) => { const r = e.currentTarget.getBoundingClientRect(); setAdding({ x: r.left, y: r.bottom + 4 }) }}>
              + {tr('Thêm thuộc tính')}
            </button>
          )}
        </div>
      )}
      {err && <p role="alert" className="status">{err}</p>}
      {menu && data && (
        <PropertyMenu where="page" x={menu.x} y={menu.y} col={menu.col} columns={columns} path={db} onChanged={async () => { await reload(); dbChanged(db, undefined, self.current) }} onError={setErr} onClose={() => setMenu(null)} />
      )}
      {adding && data && (
        <AddPropertyMenu x={adding.x} y={adding.y} columns={columns} path={db} onError={setErr} onClose={() => setAdding(null)} onAdded={reload} />
      )}
    </div>
  )
}
