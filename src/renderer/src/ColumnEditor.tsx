import { useState } from 'react'
import type { Column, ColumnType } from '../../main/databases'
import { newColumnId } from '../../main/dbquery'
import { OPTION_COLORS, COLOR_LABELS } from '../../main/optionColors'
import { tr } from './i18n'

const types = (): [ColumnType, string][] => [
  ['text', tr('Văn bản')],
  ['number', tr('Số')],
  ['checkbox', tr('Hộp chọn')],
  ['select', tr('Lựa chọn')],
  ['date', tr('Ngày')]
]

/** Edits a list of columns in memory; the parent decides when to save it. */
export function ColumnEditor({ initial, onSave, onCancel, saveLabel }: {
  initial: Column[]
  onSave: (cols: Column[]) => void
  onCancel?: () => void
  saveLabel: string
}) {
  const [cols, setCols] = useState<Column[]>(initial)
  const set = (i: number, patch: Partial<Column>) => setCols(cols.map((c, j) => (j === i ? { ...c, ...patch } : c)))
  const move = (i: number, d: number) => {
    const j = i + d
    if (j < 0 || j >= cols.length) return
    const n = [...cols]
    ;[n[i], n[j]] = [n[j], n[i]]
    setCols(n)
  }
  const add = () => {
    const name = `Cột ${cols.length + 1}`
    setCols([...cols, { id: newColumnId(name, cols.map((c) => c.id)), name, type: 'text' }])
  }

  return (
    <div className="coleditor">
      <ul>
        {cols.map((c, i) => (
          <li key={c.id} className="col">
            <div className="colmain">
              <input className="colname" aria-label={tr('Tên cột {n}', { n: i + 1 })} value={c.name} onChange={(e) => set(i, { name: e.target.value })} />
              <select aria-label={tr('Kiểu cột {n}', { n: i + 1 })} value={c.type} onChange={(e) => set(i, { type: e.target.value as ColumnType, ...(e.target.value === 'select' ? {} : { options: undefined }) })}>
                {types().map(([t, l]) => <option key={t} value={t}>{l}</option>)}
              </select>
              <input aria-label={tr('Giá trị mặc định của cột {n}', { n: i + 1 })} placeholder={tr('Mặc định')} value={c.default ?? ''} onChange={(e) => set(i, { default: e.target.value || undefined })} />
              <div className="colbtns">
                <label className="colhide"><input type="checkbox" aria-label={tr('Ẩn cột {n}', { n: i + 1 })} checked={!!c.hidden} onChange={(e) => set(i, { hidden: e.target.checked || undefined })} /> {tr('Ẩn')}</label>
                <button aria-label={tr('Đưa cột {n} lên', { n: i + 1 })} onClick={() => move(i, -1)} disabled={i === 0}>↑</button>
                <button aria-label={tr('Đưa cột {n} xuống', { n: i + 1 })} onClick={() => move(i, 1)} disabled={i === cols.length - 1}>↓</button>
                <button className="danger" aria-label={tr('Xoá cột {n}', { n: i + 1 })} onClick={() => setCols(cols.filter((_, j) => j !== i))}>{tr('Xoá')}</button>
              </div>
            </div>
            {c.type === 'select' && (
              <div className="colopts">
                <input
                  aria-label={tr('Các lựa chọn của cột {n}', { n: i + 1 })}
                  placeholder={tr('Lựa chọn, cách nhau bằng dấu phẩy')}
                  value={(c.options ?? []).join(', ')}
                  onChange={(e) => set(i, { options: e.target.value.split(',').map((o) => o.trimStart()) })}
                />
                <div className="chips">
                  {(c.options ?? []).filter((o) => o.trim()).map((o) => (
                    <label key={o} className={`opt opt-${c.optionColors?.[o.trim()] ?? 'gray'}`}>{o.trim()}{' '}
                      <select aria-label={tr('Màu của lựa chọn {option} (cột {n})', { option: o.trim(), n: i + 1 })} value={c.optionColors?.[o.trim()] ?? 'gray'}
                        onChange={(e) => set(i, { optionColors: { ...(c.optionColors ?? {}), [o.trim()]: e.target.value } })}>
                        {OPTION_COLORS.map((k) => <option key={k} value={k}>{tr(COLOR_LABELS[k])}</option>)}
                      </select>
                    </label>
                  ))}
                </div>
              </div>
            )}
          </li>
        ))}
      </ul>
      <div className="row actions">
        <button onClick={add}>{tr('+ Thêm cột')}</button>
        <button className="primary" onClick={() => onSave(cols)} disabled={cols.length === 0}>{saveLabel}</button>
        {onCancel && <button onClick={onCancel}>{tr('Huỷ')}</button>}
      </div>
      {cols.length > 0 && <p className="status">{tr('Xoá cột chỉ ẩn nó khỏi bảng; dữ liệu vẫn nằm trong các file .md.')}</p>}
    </div>
  )
}
