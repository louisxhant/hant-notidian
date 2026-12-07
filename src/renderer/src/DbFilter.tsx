import { optionCounts, dateGroupCounts, type DateGroup, type Filter } from '../../main/dbquery'
import type { Column, Row } from '../../main/databases'

/**
 * The funnel menu of one column: checkboxes with counts for select / checkbox columns, the date
 * buckets (overdue / next 7 days / later) for dates, a "contains" box for text and numbers.
 */
export function FilterMenu({ col, rows, filter, onChange, onClose }: {
  col: Column
  rows: Row[]
  filter: Filter | undefined
  onChange: (f: Filter) => void
  onClose: () => void
}) {
  const f: Filter = filter ?? { column: col.id }
  const toggle = <T extends string>(list: T[] | undefined, v: T): T[] => ((list ?? []).includes(v) ? (list ?? []).filter((x) => x !== v) : [...(list ?? []), v])
  return (
    <div className="popover" role="dialog" aria-label={`Lọc ${col.name}`}>
      {(col.type === 'select' || col.type === 'checkbox') && optionCounts(rows, col).map((o) => (
        <label key={o.value || '∅'}>
          <input type="checkbox" checked={f.values?.includes(o.value) ?? false} onChange={() => onChange({ ...f, values: toggle(f.values, o.value) })} />
          <span>{o.label}</span><span className="status">{o.count}</span>
        </label>
      ))}
      {col.type === 'date' && dateGroupCounts(rows, col).map((g) => (
        <label key={g.group}>
          <input type="checkbox" checked={f.groups?.includes(g.group) ?? false} onChange={() => onChange({ ...f, groups: toggle<DateGroup>(f.groups, g.group) })} />
          <span>{g.label}</span><span className="status">{g.count}</span>
        </label>
      ))}
      {(col.type === 'text' || col.type === 'number') && (
        <input autoFocus aria-label={`${col.name} chứa chữ`} placeholder="chứa chữ…" value={f.text ?? ''} onChange={(e) => onChange({ ...f, text: e.target.value })} />
      )}
      <div className="row">
        <button onClick={() => onChange({ column: col.id })}>Bỏ lọc</button>
        <button onClick={onClose}>Xong</button>
      </div>
    </div>
  )
}

/** Short text for a filter chip. */
export function describeFilter(col: Column, f: Filter): string {
  if (f.text) return `${col.name} chứa “${f.text}”`
  if (f.groups?.length) return `${col.name}: ${f.groups.map((g) => ({ overdue: 'quá hạn', week: '7 ngày tới', later: 'sau đó', none: 'chưa có ngày' })[g]).join(', ')}`
  if (f.values?.length) return `${col.name}: ${f.values.map((v) => (v === '' ? '(trống)' : v === 'true' ? 'đã chọn' : v === 'false' ? 'chưa chọn' : v)).join(', ')}`
  return col.name
}
