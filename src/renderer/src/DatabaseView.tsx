import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { newRowValues, useLiveDb } from './liveDb'
import { askText } from './AskText'
import type { Column, Database, DbView } from '../../main/databases'
import { sortRowsBy, filterRows, searchRows, groupRows, nextSorts, isActive, isGroupable, sameQuery, hiddenInList, setHidden, type Filter, type Sort } from '../../main/dbquery'
import { PropValue } from './PropValue'
import { titleMaps, valueText } from '../../main/proptypes'
import { addOptionTo } from './OptionPicker'
import { Icon } from './Icon'
import { FilterMenu, describeFilter } from './DbFilter'
import { Kanban, Calendar } from './DbViews'
import { DatabaseSettings } from './DatabaseSettings'
import { tr } from './i18n'
import { PropertyMenu, AddPropertyMenu, propIcon } from './PropertyMenu'
import { isWeb } from './webapi'
import { Popover, within } from './popover'
import { dbChanged, onDbChange, withCell } from './dbEvents'
import { saveQuery, savedQuery, startQuery } from './dbstate'

const views = (): [DbView, string, string][] => [['table', tr('Bảng'), 'table'], ['kanban', 'Kanban', 'kanban'], ['calendar', tr('Lịch'), 'calendar']]
type Menu = null | 'sort' | 'group' | 'cols' | 'new' | `filter:${string}`
// the row actions (Open, Delete) scale with the font size and language, so their column is sized in em
const ROWBTNS_W = '6em'
const MIN_W = 60

/** Starting width of a table column, by what it holds (a column can then be dragged wider or narrower). */
export function defaultWidth(c: Pick<Column, 'type'>, first: boolean): number {
  if (first) return 260
  switch (c.type) {
    case 'text': case 'place': return 260
    case 'multi_select': case 'relation': case 'files': case 'person': case 'rollup': return 220
    case 'url': case 'email': case 'phone': case 'formula': return 200
    case 'number': case 'id': return 110
    case 'checkbox': return 90
    default: return 170
  }
}

export function DatabaseView({ path, onDeleted, onOpenRow, onIcon }: { path: string; onDeleted: () => void; onOpenRow?: (id: string) => void; onIcon?: (x: number, y: number, current?: string) => void }) {
  const [db, setDb] = useState<Database | null>(null)
  const [err, setErr] = useState('')
  const [msg, setMsg] = useState('')
  const [sorts, setSortsState] = useState<Sort[]>([])
  const [filters, setFiltersState] = useState<Filter[]>([])
  const [q, setQ] = useState('')
  const [view, setView] = useState<DbView | null>(null)
  const [groupBy, setGroupBy] = useState('')
  const [menu, setMenu] = useState<Menu>(null)
  const [drawer, setDrawer] = useState(false)
  const [templates, setTemplates] = useState<string[]>([])
  const [propMenu, setPropMenu] = useState<{ x: number; y: number; col: Column } | null>(null)
  const [adding, setAdding] = useState<{ x: number; y: number } | null>(null)
  // long text wraps in its cell or stays on one line; remembered per database
  const [wrap, setWrap] = useState(() => localStorage.getItem(`wrapcells:${path}`) === '1')
  const toggleWrap = () => { const v = !wrap; setWrap(v); localStorage.setItem(`wrapcells:${path}`, v ? '1' : '0') }
  // column widths dragged by the user, remembered per database on this machine
  const [widths, setWidths] = useState<Record<string, number>>(() => {
    try { return JSON.parse(localStorage.getItem(`colwidths:${path}`) ?? '{}') as Record<string, number> } catch { return {} }
  })
  const resize = (e: React.PointerEvent<HTMLSpanElement>, id: string, from: number) => {
    e.preventDefault()
    e.stopPropagation()
    const handle = e.currentTarget
    handle.setPointerCapture(e.pointerId)
    const x0 = e.clientX
    let now = from
    const move = (m: PointerEvent) => { now = Math.max(MIN_W, Math.round(from + m.clientX - x0)); setWidths((w) => ({ ...w, [id]: now })) }
    const up = () => {
      handle.removeEventListener('pointermove', move)
      handle.removeEventListener('pointerup', up)
      handle.removeEventListener('pointercancel', up)
      setWidths((w) => { const n = { ...w, [id]: now }; localStorage.setItem(`colwidths:${path}`, JSON.stringify(n)); return n })
    }
    handle.addEventListener('pointermove', move)
    handle.addEventListener('pointerup', up)
    handle.addEventListener('pointercancel', up)
  }
  const resetWidth = (id: string) => setWidths((w) => { const n = { ...w }; delete n[id]; localStorage.setItem(`colwidths:${path}`, JSON.stringify(n)); return n })

  // the first read of the database also sets the sorts and filters the view opens with
  const started = useRef(false)
  const viewRef = useRef<DbView | null>(null)
  const load = useCallback(async () => {
    const d = await window.api.readDatabase(path)
    if (!started.current) {
      started.current = true
      const q = startQuery(path, viewRef.current ?? d.schema.defaultView ?? 'table', d.schema)
      setSortsState(q.sorts)
      setFiltersState(q.filters)
    }
    setDb(d)
    setTemplates(await window.api.listRowTemplates(path))
  }, [path])
  useEffect(() => { load().catch((e) => setErr((e as Error).message)) }, [load])
  // a row page or another view of this database changed something: show it here too
  const self = useRef({})
  useEffect(() => onDbChange((e) => {
    if (e.path !== path || e.source === self.current) return
    if (e.cell) { const c = e.cell; setDb((d) => (d ? { ...d, rows: withCell(d.rows, c.id, c.column, c.value) } : d)) }
    else void load().catch(() => undefined)
  }), [path, load])
  useLiveDb(path, load)

  // the last cell save per row: it can rename the row's file, so opening the row waits for it and uses the id it returns
  const saving = useRef(new Map<string, Promise<string>>())
  const openRow = async (id: string) => {
    const p = saving.current.get(id)
    onOpenRow?.(p ? await p.catch(() => id) : id)
  }
  const run = async (fn: () => Promise<unknown>) => {
    try { setErr(''); await fn(); await load(); dbChanged(path, undefined, self.current) } catch (e) { setErr((e as Error).message) }
  }
  // a cell shows its new value at once; the file is written behind it, and a failed write puts the old value back
  const pendingSaves = useRef(0)
  const saveCell = (id: string, column: string, value: unknown, track: (p: Promise<string>) => Promise<string> = (p) => p) => {
    setErr('')
    setDb((d) => (d ? { ...d, rows: withCell(d.rows, id, column, value) } : d))
    dbChanged(path, { path, id, column, value }, self.current)
    pendingSaves.current++
    void track(window.api.updateCell(path, id, column, value))
      .catch((e) => { setErr(tr('Không lưu được: {msg}', { msg: (e as Error).message })); dbChanged(path) })
      // formulas, rollups and a renamed row file come back with the read; it waits for the last save so a value typed meanwhile does not flicker back
      .finally(() => { if (--pendingSaves.current === 0) void load().catch((e) => setErr((e as Error).message)) })
  }

  const columns = db?.schema.columns ?? []
  const visible = columns.filter((c) => !hiddenInList(c))
  const current: DbView = view ?? db?.schema.defaultView ?? 'table'
  viewRef.current = current
  // Kanban lanes come from a select or status column; a table can also be grouped by a multi-select
  const selectCols = columns.filter((c) => c.type === 'select' || c.type === 'status')
  const groupCols = columns.filter(isGroupable)
  // the calendar uses a date column, else when rows were created / last edited
  const dateCols = [...columns.filter((c) => c.type === 'date'), ...columns.filter((c) => c.type === 'created_time' || c.type === 'last_edited_time')]
  // a column can be removed or have its key renamed while a filter on it is set: ignore that filter
  const activeFilters = filters.filter((x) => isActive(x) && columns.some((c) => c.id === x.column))

  const rows = useMemo(() => {
    if (!db) return []
    const titles = titleMaps(db.relations)
    const found = filterRows(searchRows(db.rows, columns, q, titles), columns, filters, undefined, titles)
    return sortRowsBy(found, columns, sorts)
  }, [db, columns, filters, q, sorts])

  if (!db) return <div className="doc status">{err || tr('Đang tải…')}</div>

  // every change the user makes to sorts or filters is kept for this database and view
  const setQuery = (s: Sort[], f: Filter[]) => {
    setSortsState(s)
    setFiltersState(f)
    saveQuery(path, current, { sorts: s, filters: f.filter(isActive) })
  }
  const setSorts = (s: Sort[]) => setQuery(s, filters)
  const setFilters = (f: Filter[]) => setQuery(sorts, f)
  const setFilter = (f: Filter) => setFilters([...filters.filter((x) => x.column !== f.column), f])
  const switchView = (v: DbView) => {
    if (v === current) return
    setView(v)
    const s = startQuery(path, v, db.schema)
    setSortsState(s.sorts)
    setFiltersState(s.filters)
  }
  const defaults = db.schema.viewDefaults?.[current]
  const now = { sorts, filters: activeFilters }
  const isDefault = !!defaults && sameQuery(now, defaults)
  const saveDefault = () => run(async () => {
    await window.api.updateDbSettings(path, { viewDefaults: { ...db.schema.viewDefaults, [current]: now } })
    // the view follows the default from now on, also when it is changed on another machine
    saveQuery(path, current, null)
    setMsg(tr('Đã lưu sắp xếp và lọc mặc định cho kiểu xem này'))
  })
  const clearDefault = () => run(async () => {
    const rest = { ...db.schema.viewDefaults }
    delete rest[current]
    await window.api.updateDbSettings(path, { viewDefaults: rest })
    // showing the default that was just removed: back to the plain order
    if (isDefault || savedQuery(path, current) === undefined) { setSortsState([]); setFiltersState([]) }
    setMsg(tr('Đã bỏ sắp xếp và lọc mặc định'))
  })
  const resetQuery = () => {
    saveQuery(path, current, null)
    setSortsState(defaults?.sorts ?? [])
    setFiltersState(defaults?.filters ?? [])
  }
  const colName = (id: string) => columns.find((c) => c.id === id)?.name ?? id
  const total = db.rows.length
  const hasQuery = !!q || activeFilters.length > 0
  const pick = (m: Menu) => setMenu(menu === m ? null : m)
  const addRow = async (tpl?: string, extra?: Record<string, unknown>) => {
    const values = await newRowValues(path, extra, () => askText(tr('Tên task mới')))
    if (values !== null) await run(() => window.api.addRow(path, tpl, values))
  }

  const addOption = (c: Column, o: string) => addOptionTo(path, columns, c, o)

  // the first visible text column is the row's title (Notion's "Name")
  const titleId = visible.find((c) => c.type === 'text')?.id
  const cell = (c: Column, r: Database['rows'][number]) => {
    const track = (p: Promise<string>) => {
      saving.current.set(r.id, p)
      return p.finally(() => { if (saving.current.get(r.id) === p) saving.current.delete(r.id) })
    }
    // an ID is a link that opens the row as a page (as in Notion)
    if (c.type === 'id' && onOpenRow) {
      const text = valueText(c, r.values[c.id]) || r.id
      return <button className="idlink" title={tr('Mở thành trang')} aria-label={tr('Mở dòng {id} thành trang', { id: text })} onClick={() => void openRow(r.id)}>{text}</button>
    }
    const value = (
      <PropValue col={c} value={r.values[c.id]} db={db} label={`${c.name} – ${r.id}`} wrap={wrap}
        onAddOption={(o) => addOption(c, o)} onEditProp={(x, y) => setPropMenu({ x, y, col: c })}
        onSave={(val) => saveCell(r.id, c.id, val, track)}
        onPress={() => run(() => track(window.api.pressButton(path, r.id, c.id)))} />
    )
    // the title cell shows the row's page icon, and "Open" while the row is hovered, so a row opens without scrolling sideways
    if (c.id !== titleId) return value
    return (
      <div className="titlecell">
        <span className={'rowicon' + (r.icon ? '' : ' none')} aria-hidden="true">{r.icon || '📄'}</span>
        {value}
        {onOpenRow && (
          <button className="rowopen" onClick={() => void openRow(r.id)} aria-label={tr('Mở dòng {id} thành trang', { id: r.id })} title={tr('Mở thành trang')}>
            <Icon name="open" size={12} /> {tr('Mở')}
          </button>
        )}
      </div>
    )
  }

  // grouped by a multi-select a row shows once per option, so the group is part of its key
  // a cloud-only row (OneDrive Files On-Demand) is not read until opened: its file name and a marker, no cells to edit
  const cloudCells = (r: Database['rows'][number]) => (
    <td colSpan={Math.max(visible.length, 1)} className="cloudrow">
      {onOpenRow
        ? <button className="idlink" title={tr('Tệp chỉ có trên đám mây: mở dòng để tải tệp này về')} onClick={() => void openRow(r.id)}>☁ {r.id}</button>
        : <span title={tr('Tệp chỉ có trên đám mây: mở dòng để tải tệp này về')}>☁ {r.id}</span>} <span className="cloudhint">{tr('Chỉ trên đám mây – mở để tải')}</span>
    </td>
  )
  const body = (list: typeof rows, group = '') => list.map((r) => (
    <tr key={`${group}/${r.id}`}>
      {r.cloudOnly ? cloudCells(r) : visible.map((c) => <td key={c.id} className={`t-${c.type}`}>{cell(c, r)}</td>)}
      <td className="rowbtns">{onOpenRow && !titleId && !visible.some((c) => c.type === 'id') && !r.cloudOnly && <button onClick={() => void openRow(r.id)} aria-label={tr('Mở dòng {id} thành trang', { id: r.id })} title={tr('Mở thành trang')}>↗ {tr('Mở')}</button>}{path !== 'HKB/Tasks' && <button onClick={() => run(() => window.api.deleteRow(path, r.id))} aria-label={tr('Xoá dòng {id}', { id: r.id })}>{tr('Xoá')}</button>}</td>
    </tr>
  ))

  const groupCol = columns.find((c) => c.id === groupBy)
  const widthOf = (c: Column) => widths[c.id] ?? defaultWidth(c, c.id === titleId)
  const tableW = `calc(${visible.reduce((s, c) => s + widthOf(c), 0)}px + ${ROWBTNS_W})`
  const table = (
    <div className="tablescroll">
    <table className={'dbtable ' + (wrap ? 'wrapcells' : 'nowrapcells')} style={{ width: tableW }}>
      <colgroup>
        {visible.map((c) => <col key={c.id} style={{ width: widthOf(c) }} />)}
        <col style={{ width: ROWBTNS_W }} />
      </colgroup>
      <thead>
        <tr>
          {visible.map((c) => {
            const si = sorts.findIndex((x) => x.column === c.id)
            const dir = si >= 0 ? sorts[si].dir : null
            const filtered = activeFilters.some((f) => f.column === c.id)
            return (
              <th key={c.id} scope="col" onContextMenu={(e) => { e.preventDefault(); setPropMenu({ x: e.clientX, y: e.clientY, col: c }) }} aria-sort={dir === 'asc' ? 'ascending' : dir === 'desc' ? 'descending' : 'none'}>
                <span className="thwrap">
                  <button className="thbtn" onClick={() => setSorts(nextSorts(sorts, c.id))} title={tr('Bấm để sắp xếp: tăng, giảm, bỏ')}>
                    <span className="thicon" aria-hidden="true">{propIcon(c)}</span>{c.name}{dir && <Icon name={dir === 'asc' ? 'up' : 'down'} size={12} />}{dir && sorts.length > 1 && <sup className="sortn">{si + 1}</sup>}
                  </button>
                  {c.type !== 'button' && (
                    <button data-filterbtn={c.id} className={'fbtn' + (filtered ? ' on' : '')} aria-label={tr('Lọc {name}', { name: c.name })} aria-expanded={menu === `filter:${c.id}`} onClick={() => pick(`filter:${c.id}`)}>
                      <Icon name="filter" size={12} />
                    </button>
                  )}
                </span>
                {menu === `filter:${c.id}` && <FilterMenu col={c} rows={db.rows} filter={filters.find((f) => f.column === c.id)} onChange={setFilter} onClose={() => setMenu(null)} ignore={(t) => within(t, `[data-filterbtn="${c.id}"]`)} />}
                <span className="colresize" role="separator" aria-orientation="vertical" aria-label={tr('Kéo để đổi độ rộng cột {name}', { name: c.name })}
                  title={tr('Kéo để đổi độ rộng, bấm đúp để trả về mặc định')}
                  onPointerDown={(e) => resize(e, c.id, widthOf(c))} onDoubleClick={() => resetWidth(c.id)} />
              </th>
            )
          })}
          <th scope="col" className="addcol">
            <button className="ghost" title={tr('Thêm thuộc tính')} aria-label={tr('Thêm thuộc tính')} onClick={(e) => { const r = e.currentTarget.getBoundingClientRect(); setAdding({ x: r.left, y: r.bottom + 4 }) }}>+</button>
          </th>
        </tr>
      </thead>
      <tbody>
        {groupCol
          ? groupRows(rows, groupCol).flatMap((g) => [
              <tr key={`g-${g.key}`} className="grouprow"><th colSpan={visible.length + 1} scope="colgroup">{g.key === '' ? tr(g.label) : g.label} <span className="status">{g.rows.length}</span></th></tr>,
              ...body(g.rows, `g-${g.key}`)
            ])
          : body(rows)}
      </tbody>
    </table>
    </div>
  )

  const empty = rows.length === 0 && (
    <p className="status emptystate">
      {hasQuery ? tr('Không có dòng nào khớp bộ lọc.') : tr('Chưa có dòng nào.')}{' '}
      {hasQuery ? <button onClick={() => { setFilters([]); setQ('') }}>{tr('Xoá tất cả')}</button> : <button onClick={() => addRow()}>{tr('+ Dòng mới')}</button>}
    </p>
  )

  return (
    <div className="doc dbview">
      <h1 className="dbtitle">
        {onIcon && <button className={'pageicon inline' + (db.schema.icon ? '' : ' noicon')} aria-label={tr('Đổi icon')} onClick={(e) => onIcon(e.clientX, e.clientY + 12, db.schema.icon)}>{db.schema.icon || '▦'}</button>}
        {db.schema.name}
      </h1>
      {db.schema.description && <p className="status">{db.schema.description}</p>}

      <div className="toolbar" role="toolbar" aria-label={tr('Công cụ database')}>
        <div role="tablist" aria-label={tr('Kiểu xem')} className="viewtabs">
          {views().map(([id, label, icon]) => (
            <button key={id} role="tab" aria-selected={current === id} className={current === id ? 'on' : ''} onClick={() => switchView(id)}><Icon name={icon} /> {label}</button>
          ))}
        </div>
        <div className="menuwrap">
          <button aria-expanded={menu === 'sort'} onClick={() => pick('sort')}><Icon name="sort" /> {tr('Sắp xếp')}{sorts.length ? ` (${sorts.length})` : ''}</button>
          {menu === 'sort' && (
            <Popover label={tr('Sắp xếp')} onClose={() => setMenu(null)} className="sortpop">
              {sorts.map((s, i) => (
                <div key={s.column} className="row sortrow">
                  <select aria-label={tr('Sắp xếp {n} theo cột', { n: i + 1 })} value={s.column} onChange={(e) => setSorts(sorts.map((x, j) => (j === i ? { ...x, column: e.target.value } : x)))}>
                    {columns.filter((c) => c.id === s.column || !sorts.some((x) => x.column === c.id)).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                  </select>
                  <button onClick={() => setSorts(sorts.map((x, j) => (j === i ? { ...x, dir: x.dir === 'asc' ? 'desc' : 'asc' } : x)))}>{s.dir === 'desc' ? tr('↓ Giảm dần') : tr('↑ Tăng dần')}</button>
                  <button aria-label={tr('Bỏ sắp xếp theo {name}', { name: colName(s.column) })} onClick={() => setSorts(sorts.filter((_, j) => j !== i))}><Icon name="x" size={10} /></button>
                </div>
              ))}
              {columns.some((c) => !sorts.some((x) => x.column === c.id)) && (
                <select aria-label={tr('Thêm sắp xếp theo cột')} value="" onChange={(e) => e.target.value && setSorts([...sorts, { column: e.target.value, dir: 'asc' }])}>
                  <option value="">{sorts.length ? tr('+ Thêm sắp xếp') : tr('Sắp xếp theo…')}</option>
                  {columns.filter((c) => !sorts.some((x) => x.column === c.id)).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                </select>
              )}
            </Popover>
          )}
        </div>
        {current === 'table' && (
          <div className="menuwrap">
            <button aria-expanded={menu === 'group'} onClick={() => pick('group')}><Icon name="group" /> {tr('Nhóm')}{groupBy ? ' (1)' : ''}</button>
            {menu === 'group' && (
              <Popover label={tr('Nhóm')} onClose={() => setMenu(null)}>
                <select aria-label={tr('Nhóm theo cột')} value={groupBy} onChange={(e) => setGroupBy(e.target.value)}>
                  <option value="">{tr('Không nhóm')}</option>
                  {groupCols.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                </select>
              </Popover>
            )}
          </div>
        )}
        <div className="menuwrap">
          <button aria-expanded={menu === 'cols'} onClick={() => pick('cols')}><Icon name="columns" /> {tr('Cột')}</button>
          {menu === 'cols' && (
            <Popover label={tr('Hiện / ẩn cột')} onClose={() => setMenu(null)}>
              <p className="status">{tr('Chỉ ẩn trên danh sách; trang chi tiết ẩn / hiện riêng.')}</p>
              {columns.map((c) => (
                <label key={c.id}>
                  <input type="checkbox" checked={!hiddenInList(c)} disabled={!hiddenInList(c) && visible.length === 1} onChange={() => run(() => window.api.updateSchema(path, columns.map((x) => (x.id === c.id ? setHidden(x, 'list', !hiddenInList(x)) : x))))} />
                  <span>{c.name}</span>
                </label>
              ))}
            </Popover>
          )}
        </div>
        <label className="searchfield"><Icon name="search" /><input aria-label={tr('Tìm trong database')} placeholder={tr('Tìm…')} value={q} onChange={(e) => setQ(e.target.value)} /></label>
        <button onClick={() => run(async () => { const r = await window.api.exportCsv(path); if (r) setMsg(tr('Đã xuất {n} dòng ra {file}', { n: r.rows, file: r.file })) })}><Icon name="download" /> {tr('Xuất CSV')}</button>
        {!isWeb() && <button onClick={() => void window.api.revealDatabase(path)}><Icon name="folder" /> {tr('Mở thư mục')}</button>}
        {current === 'table' && <button aria-pressed={wrap} className={wrap ? 'on' : ''} title={tr('Chữ dài xuống dòng trong ô, hoặc giữ một dòng')} onClick={toggleWrap}>↵ {tr('Xuống dòng')}</button>}
        <div className="menuwrap">
          <button className="primary" aria-expanded={menu === 'new'} onClick={() => pick('new')}><Icon name="plus" /> {tr('Mới')} <Icon name="chevron" size={12} /></button>
          {menu === 'new' && (
            <Popover role="menu" label={tr('Tạo dòng mới')} onClose={() => setMenu(null)}>
              <button role="menuitem" onClick={() => { setMenu(null); void addRow('') }}>{tr('Dòng trống')}</button>
              {templates.map((t) => <button key={t} role="menuitem" onClick={() => { setMenu(null); void addRow(t) }}>{t === db.schema.defaultTemplate ? tr('Từ mẫu “{name}” (mặc định)', { name: t }) : tr('Từ mẫu “{name}”', { name: t })}</button>)}
              <button role="menuitem" onClick={() => { setMenu(null); void run(async () => { const r = await window.api.importCsv(path)
                if (!r) return
                setMsg([
                  r.skipped.length ? tr('Đã nhập {n} dòng; bỏ qua cột không khớp: {cols}', { n: r.rows, cols: r.skipped.join(', ') }) : tr('Đã nhập {n} dòng', { n: r.rows }),
                  ...(r.ambiguous.length ? [tr('bỏ qua liên kết vì nhiều dòng trùng tên: {list}', { list: r.ambiguous.join('; ') })] : []),
                  ...(r.unmatched.length ? [tr('bỏ qua liên kết không tìm thấy: {list}', { list: r.unmatched.join('; ') })] : [])
                ].join(' · ')) }) }}>{tr('Nhập từ CSV…')}</button>
            </Popover>
          )}
        </div>
        <button aria-expanded={drawer} aria-label={tr('Cài đặt database')} onClick={() => setDrawer(!drawer)}><Icon name="settings" /></button>
      </div>

      {(sorts.length > 0 || activeFilters.length > 0 || groupBy || defaults) && (
        <div className="chips" aria-label={tr('Đang áp dụng')}>
          {sorts.map((s) => (
            <span key={s.column} className="chip">{tr('Sắp xếp: {name}', { name: colName(s.column) })} {s.dir === 'asc' ? '↑' : '↓'} <button aria-label={tr('Bỏ sắp xếp theo {name}', { name: colName(s.column) })} onClick={() => setSorts(sorts.filter((x) => x.column !== s.column))}><Icon name="x" size={10} /></button></span>
          ))}
          {activeFilters.map((f) => (
            <span key={f.column} className="chip">{describeFilter(columns.find((c) => c.id === f.column)!, f)} <button aria-label={tr('Bỏ lọc {name}', { name: colName(f.column) })} onClick={() => setFilters(filters.filter((x) => x.column !== f.column))}><Icon name="x" size={10} /></button></span>
          ))}
          {groupBy && <span className="chip">{tr('Nhóm: {name}', { name: colName(groupBy) })} <button aria-label={tr('Bỏ nhóm')} onClick={() => setGroupBy('')}><Icon name="x" size={10} /></button></span>}
          {(sorts.length > 0 || activeFilters.length > 0 || groupBy) && <button className="link" onClick={() => { setQuery([], []); setGroupBy('') }}>{tr('Xoá tất cả')}</button>}
          {isDefault && <span className="status defaultnote">{tr('Đang dùng mặc định')}</span>}
          {!isDefault && (sorts.length > 0 || activeFilters.length > 0) && <button className="link" onClick={() => void saveDefault()}>{tr('Lưu làm mặc định')}</button>}
          {defaults && !isDefault && <button className="link" title={tr('Bỏ sắp xếp và lọc đang đặt, dùng lại mặc định của database')} onClick={resetQuery}>{tr('Đặt lại')}</button>}
          {defaults && <button className="link" onClick={() => void clearDefault()}>{tr('Bỏ mặc định')}</button>}
        </div>
      )}

      {current === 'table' && table}
      {current === 'kanban' && (selectCols.length
        ? <Kanban onOpen={onOpenRow} titles={titleMaps(db.relations)} columns={columns} rows={rows} by={selectCols.find((c) => c.id === groupBy) ?? selectCols[0]}
            onMove={(id, v) => saveCell(id, (selectCols.find((c) => c.id === groupBy) ?? selectCols[0]).id, v)}
            onAdd={(v) => addRow(undefined, { [(selectCols.find((c) => c.id === groupBy) ?? selectCols[0]).id]: v })} />
        : <p className="status">{tr('Kanban cần một cột kiểu “Lựa chọn” (ví dụ Trạng thái). Thêm cột trong Cài đặt database › Thuộc tính.')}</p>)}
      {current === 'calendar' && (dateCols.length
        ? <Calendar onOpen={onOpenRow} columns={columns} rows={rows} by={dateCols[0]} onAdd={dateCols[0].type === 'date' ? (d) => addRow(undefined, { [dateCols[0].id]: d }) : undefined} />
        : <p className="status">{tr('Lịch cần một cột kiểu “Ngày”. Thêm cột trong Cài đặt database › Thuộc tính.')}</p>)}
      {current !== 'calendar' && empty}

      <button onClick={() => addRow()}>{tr('+ Dòng mới')}</button>
      <p className="status" role="status">
        {hasQuery || rows.length !== total ? tr('{shown} / {total} dòng', { shown: rows.length, total }) : tr('{n} dòng', { n: total })} · {db.path === 'HKB/Tasks' ? tr('mỗi dòng là một task trong HKB') : tr('mỗi dòng là một file .md trong thư mục “{path}”', { path: db.path })}{msg ? ` · ${msg}` : ''}
      </p>
      {err && <p role="alert" className="status">{err}</p>}

      {propMenu && (
        <PropertyMenu where="list" x={propMenu.x} y={propMenu.y} col={propMenu.col} columns={columns} path={path} onChanged={() => run(async () => undefined)} onError={setErr} onClose={() => setPropMenu(null)} />
      )}
      {adding && (
        <AddPropertyMenu x={adding.x} y={adding.y} columns={columns} path={path} onError={setErr} onClose={() => setAdding(null)} onAdded={load} />
      )}
      {drawer && (
        <DatabaseSettings db={db} path={path} templates={templates} onChanged={() => run(async () => undefined)} onClose={() => setDrawer(false)} onDeleted={onDeleted} />
      )}
    </div>
  )
}
