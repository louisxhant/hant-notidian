import { optionCounts, dateGroupCounts, isDateLike, isOptionFilter, type DateGroup, type Filter } from '../../main/dbquery'
import type { Column, Row } from '../../main/databases'
import { useRef } from 'react'
import { tr } from './i18n'
import { useDismiss } from './popover'

/**
 * The funnel menu of one column: checkboxes with counts for select / checkbox columns, the date
 * buckets (overdue / next 7 days / later) for dates, a "contains" box for text and numbers.
 */
export function FilterMenu({ col, rows, filter, onChange, onClose, ignore }: {
  col: Column
  rows: Row[]
  filter: Filter | undefined
  onChange: (f: Filter) => void
  onClose: () => void
  /** What can be clicked without closing the menu (its own toggle button). */
  ignore?: (target: Node) => boolean
}) {
  // a click outside or Escape closes it; every change is already applied, so nothing typed is lost
  const ref = useRef<HTMLDivElement>(null)
  useDismiss(ref, onClose, ignore)
  const f: Filter = filter ?? { column: col.id }
  const toggle = <T extends string>(list: T[] | undefined, v: T): T[] => ((list ?? []).includes(v) ? (list ?? []).filter((x) => x !== v) : [...(list ?? []), v])
  return (
    <div ref={ref} className="popover" role="dialog" aria-label={tr('Lọc {name}', { name: col.name })}>
      {isOptionFilter(col) && optionCounts(rows, col).map((o) => (
        <label key={o.value || '∅'}>
          <input type="checkbox" checked={f.values?.includes(o.value) ?? false} onChange={() => onChange({ ...f, values: toggle(f.values, o.value) })} />
          <span>{col.type === 'checkbox' || o.value === '' ? tr(o.label) : o.label}</span><span className="status">{o.count}</span>
        </label>
      ))}
      {isDateLike(col) && dateGroupCounts(rows, col).map((g) => (
        <label key={g.group}>
          <input type="checkbox" checked={f.groups?.includes(g.group) ?? false} onChange={() => onChange({ ...f, groups: toggle<DateGroup>(f.groups, g.group) })} />
          <span>{tr(g.label)}</span><span className="status">{g.count}</span>
        </label>
      ))}
      {!isOptionFilter(col) && !isDateLike(col) && (
        <input autoFocus aria-label={tr('{name} chứa chữ', { name: col.name })} placeholder={tr('chứa chữ…')} value={f.text ?? ''} onChange={(e) => onChange({ ...f, text: e.target.value })} />
      )}
      <div className="row">
        <button onClick={() => onChange({ column: col.id })}>{tr('Bỏ lọc')}</button>
        <button onClick={onClose}>{tr('Xong')}</button>
      </div>
    </div>
  )
}

/** Short text for a filter chip. */
export function describeFilter(col: Column, f: Filter): string {
  if (f.text) return tr('{name} chứa “{text}”', { name: col.name, text: f.text })
  if (f.groups?.length) return `${col.name}: ${f.groups.map((g) => tr(({ overdue: 'quá hạn', week: '7 ngày tới', later: 'sau đó', none: 'chưa có ngày' })[g])).join(', ')}`
  if (f.values?.length) return `${col.name}: ${f.values.map((v) => (v === '' ? tr('(trống)') : v === 'true' ? tr('đã chọn') : v === 'false' ? tr('chưa chọn') : v)).join(', ')}`
  return col.name
}
