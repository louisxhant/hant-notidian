import { useEffect, useState } from 'react'
import type { Column, ColumnType } from '../../main/databases'
import { newColumnId, hiddenInList, hiddenInPage, setHidden } from '../../main/dbquery'
import { OPTION_COLORS, COLOR_LABELS } from '../../main/optionColors'
import { AGGREGATES, STATUS_DEFAULT, STATUS_GROUPS, dependsOnRollup, hasOptions, isReadOnly, type Aggregate, type StatusGroup } from '../../main/proptypes'
import { FORMULA_FUNCTIONS } from '../../main/formula'
import { tr } from './i18n'
import { IconPicker } from './IconPicker'

/** Each type with a short text glyph, as shown in the type menu. */
export const TYPE_GLYPHS: Record<ColumnType, string> = {
  text: 'Aa', number: '#', checkbox: '☑', select: '▾', multi_select: '☰', status: '◐', date: '▦', person: '☺', files: '⎘',
  url: '↗', email: '@', phone: '☏', place: '⌖', id: '№', created_time: '◷', last_edited_time: '◶', created_by: '✎', last_edited_by: '✐',
  formula: 'ƒ', relation: '⇄', rollup: 'Σ', button: '▶'
}

export const typeLabel = (t: ColumnType): string => ({
  text: tr('Văn bản'), number: tr('Số'), checkbox: tr('Hộp chọn'), select: tr('Lựa chọn'), multi_select: tr('Nhiều lựa chọn'),
  status: tr('Trạng thái'), date: tr('Ngày'), person: tr('Người'), files: tr('Tệp & liên kết'), url: 'URL', email: 'Email',
  phone: tr('Điện thoại'), place: tr('Địa điểm'), id: 'ID', created_time: tr('Thời điểm tạo'), last_edited_time: tr('Sửa lần cuối lúc'),
  created_by: tr('Người tạo'), last_edited_by: tr('Người sửa cuối'), formula: tr('Công thức'), relation: tr('Liên kết database'),
  rollup: tr('Tổng hợp'), button: tr('Nút')
})[t]

/** The type menu, in groups like Notion's. */
export const typeGroups = (): [string, ColumnType[]][] => [
  [tr('Cơ bản'), ['text', 'number', 'select', 'multi_select', 'status', 'date', 'checkbox', 'person', 'files', 'url', 'email', 'phone', 'place']],
  [tr('Nâng cao'), ['formula', 'relation', 'rollup', 'button', 'id']],
  [tr('Tự động'), ['created_time', 'created_by', 'last_edited_time', 'last_edited_by']]
]

/** What changes with the type: options are kept for option types, a status starts with its usual three. */
export function retype(c: Column, type: ColumnType): Column {
  const next: Column = { ...c, type }
  if (!hasOptions(next)) { delete next.options; delete next.optionColors }
  if (type === 'status' && !(c.options ?? []).some((o) => o.trim())) Object.assign(next, structuredClone(STATUS_DEFAULT))
  if (isReadOnly(next) || type === 'relation' || type === 'files') delete next.default
  return next
}

/** Edits a list of columns in memory; the parent decides when to save it. */
export function ColumnEditor({ initial, onSave, onCancel, saveLabel, focus }: {
  initial: Column[]
  /** Edit only this column (Notion's "Edit property"); the others are kept as they are. */
  focus?: string
  onSave: (cols: Column[]) => void
  onCancel?: () => void
  saveLabel: string
}) {
  const [cols, setCols] = useState<Column[]>(initial)
  const [iconFor, setIconFor] = useState<{ i: number; x: number; y: number } | null>(null)
  const [dbs, setDbs] = useState<{ path: string; name: string }[]>([])
  const [targetCols, setTargetCols] = useState<Record<string, Column[]>>({})
  const set = (i: number, patch: Partial<Column>) => setCols(cols.map((c, j) => (j === i ? { ...c, ...patch } : c)))
  /** Put column `from` at position `to` (an index in the list before the move). */
  const moveTo = (from: number, to: number) => {
    if (from === to || to < 0 || to > cols.length - 1) return
    const n = [...cols]
    const [c] = n.splice(from, 1)
    n.splice(to, 0, c)
    setCols(n)
  }
  // drag to reorder: the card being dragged, and where it would land (before index `drop`).
  // Pointer events rather than HTML5 drag and drop, which a button does not start reliably in Electron.
  const [drag, setDrag] = useState<number | null>(null)
  const [drop, setDrop] = useState<number | null>(null)
  const startDrag = (e: React.PointerEvent<HTMLButtonElement>, i: number) => {
    if (e.button !== 0) return
    e.preventDefault()
    const grip = e.currentTarget
    const list = grip.closest('ul')
    grip.setPointerCapture(e.pointerId)
    setDrag(i)
    let at: number | null = null
    const where = (y: number) => {
      const cards = [...(list?.querySelectorAll<HTMLLIElement>(':scope > li.col') ?? [])]
      for (let k = 0; k < cards.length; k++) {
        const r = cards[k].getBoundingClientRect()
        if (y < r.top + r.height / 2) return k
      }
      return cards.length
    }
    const move = (m: PointerEvent) => { at = where(m.clientY); setDrop(at) }
    const up = () => {
      grip.removeEventListener('pointermove', move)
      grip.removeEventListener('pointerup', up)
      grip.removeEventListener('pointercancel', cancel)
      if (at !== null) moveTo(i, at > i ? at - 1 : at)
      setDrag(null)
      setDrop(null)
    }
    const cancel = () => { at = null; up() }
    grip.addEventListener('pointermove', move)
    grip.addEventListener('pointerup', up)
    grip.addEventListener('pointercancel', cancel)
  }
  const add = () => {
    const name = `Cột ${cols.length + 1}`
    setCols([...cols, { id: newColumnId(name, cols.map((c) => c.id)), name, type: 'text' }])
  }

  // relations pick a database; rollups pick one of its properties
  const needsDbs = cols.some((c) => c.type === 'relation' || c.type === 'rollup')
  useEffect(() => { if (needsDbs && !dbs.length) window.api.listDatabases().then(setDbs, () => undefined) }, [needsDbs])
  const linked = [...new Set(cols.filter((c) => c.type === 'relation' && c.relation?.database).map((c) => c.relation!.database))]
  useEffect(() => {
    for (const p of linked) {
      if (targetCols[p]) continue
      window.api.readDatabase(p).then((d) => setTargetCols((m) => ({ ...m, [p]: d.schema.columns })), () => undefined)
    }
  }, [linked.join('|')])

  const config = (c: Column, i: number) => {
    const n = i + 1
    if (hasOptions(c)) {
      return (
        <div className="colopts">
          <input
            aria-label={tr('Các lựa chọn của cột {n}', { n })}
            placeholder={tr('Lựa chọn, cách nhau bằng dấu phẩy')}
            value={(c.options ?? []).join(', ')}
            onChange={(e) => set(i, { options: e.target.value.split(',').map((o) => o.trimStart()) })}
          />
          <div className="chips">
            {(c.options ?? []).filter((o) => o.trim()).map((o) => (
              <label key={o} className={`opt opt-${c.optionColors?.[o.trim()] ?? 'gray'}`}>{o.trim()}{' '}
                <select aria-label={tr('Màu của lựa chọn {option} (cột {n})', { option: o.trim(), n })} value={c.optionColors?.[o.trim()] ?? 'gray'}
                  onChange={(e) => set(i, { optionColors: { ...(c.optionColors ?? {}), [o.trim()]: e.target.value } })}>
                  {OPTION_COLORS.map((k) => <option key={k} value={k}>{tr(COLOR_LABELS[k])}</option>)}
                </select>
                {c.type === 'status' && (
                  <select aria-label={tr('Nhóm của {option} (cột {n})', { option: o.trim(), n })} value={c.statusGroups?.[o.trim()] ?? 'todo'}
                    onChange={(e) => set(i, { statusGroups: { ...(c.statusGroups ?? {}), [o.trim()]: e.target.value as StatusGroup } })}>
                    {STATUS_GROUPS.map(([g, l]) => <option key={g} value={g}>{tr(l)}</option>)}
                  </select>
                )}
              </label>
            ))}
          </div>
        </div>
      )
    }
    if (c.type === 'id') {
      return (
        <div className="colopts">
          <label className="colcfg"><span>{tr('Tiền tố')}</span>
            <input aria-label={tr('Tiền tố ID của cột {n}', { n })} placeholder={tr('ví dụ: TASK (hiện TASK-12)')} value={c.idPrefix ?? ''} onChange={(e) => set(i, { idPrefix: e.target.value })} />
          </label>
          <p className="status">{tr('Số tự tăng, gán khi tạo dòng; các dòng đã có được đánh số khi lưu.')}</p>
        </div>
      )
    }
    if (c.type === 'formula') {
      return (
        <div className="colopts">
          <input className="mono" aria-label={tr('Công thức của cột {n}', { n })} placeholder={'prop("Giá") * prop("Số lượng")'} value={c.formula ?? ''} onChange={(e) => set(i, { formula: e.target.value })} />
          <p className="status">{tr('Hàm: {list}. Phép tính + - * / , so sánh == != < > <= >=, and / or / not.', { list: FORMULA_FUNCTIONS.join(', ') })}</p>
        </div>
      )
    }
    if (c.type === 'relation') {
      return (
        <div className="colopts">
          <label className="colcfg"><span>{tr('Liên kết tới database')}</span>
            <select aria-label={tr('Database liên kết của cột {n}', { n })} value={c.relation?.database ?? ''} onChange={(e) => set(i, { relation: e.target.value ? { database: e.target.value } : undefined })}>
              <option value="">{tr('— chọn —')}</option>
              {dbs.map((d) => <option key={d.path} value={d.path}>{d.path}</option>)}
            </select>
          </label>
        </div>
      )
    }
    if (c.type === 'rollup') {
      const rels = cols.filter((x) => x.type === 'relation')
      const relCol = rels.find((x) => x.id === c.rollup?.relation)
      const props = (relCol?.relation && targetCols[relCol.relation.database]) || []
      const r = { relation: '', property: '', aggregate: 'show_original' as Aggregate, ...(c.rollup ?? {}) }
      return (
        <div className="colopts colgrid">
          <label className="colcfg"><span>{tr('Cột liên kết')}</span>
            <select aria-label={tr('Cột liên kết của cột {n}', { n })} value={r.relation} onChange={(e) => set(i, { rollup: { ...r, relation: e.target.value, property: '' } })}>
              <option value="">{rels.length ? tr('— chọn —') : tr('(chưa có cột liên kết)')}</option>
              {rels.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
            </select>
          </label>
          <label className="colcfg"><span>{tr('Thuộc tính')}</span>
            <select aria-label={tr('Thuộc tính tổng hợp của cột {n}', { n })} value={r.property} onChange={(e) => set(i, { rollup: { ...r, property: e.target.value } })}>
              <option value="">{tr('— chọn —')}</option>
              {props.filter((x) => x.type !== 'button' && !dependsOnRollup(props, x)).map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
            </select>
          </label>
          <label className="colcfg"><span>{tr('Phép tính')}</span>
            <select aria-label={tr('Phép tổng hợp của cột {n}', { n })} value={r.aggregate} onChange={(e) => set(i, { rollup: { ...r, aggregate: e.target.value as Aggregate } })}>
              {AGGREGATES.map(([a, l]) => <option key={a} value={a}>{tr(l)}</option>)}
            </select>
          </label>
        </div>
      )
    }
    if (c.type === 'button') {
      const b = { label: '', property: '', value: '', ...(c.button ?? {}) }
      return (
        <div className="colopts colgrid">
          <label className="colcfg"><span>{tr('Chữ trên nút')}</span>
            <input aria-label={tr('Chữ trên nút của cột {n}', { n })} placeholder={c.name} value={b.label} onChange={(e) => set(i, { button: { ...b, label: e.target.value } })} />
          </label>
          <label className="colcfg"><span>{tr('Đặt cột')}</span>
            <select aria-label={tr('Cột mà nút {n} đặt giá trị', { n })} value={b.property} onChange={(e) => set(i, { button: { ...b, property: e.target.value } })}>
              <option value="">{tr('— chọn —')}</option>
              {cols.filter((x) => !isReadOnly(x)).map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
            </select>
          </label>
          <label className="colcfg"><span>{tr('thành giá trị')}</span>
            <input aria-label={tr('Giá trị nút {n} đặt vào', { n })} placeholder={tr('ví dụ: Xong, true, @today, @toggle')} value={b.value} onChange={(e) => set(i, { button: { ...b, value: e.target.value } })} />
          </label>
        </div>
      )
    }
    return null
  }

  return (
    <div className="coleditor">
      <ul>
        {cols.map((c, i) => (focus && c.id !== focus ? null :
          <li key={c.id} className={'col' + (drag === i ? ' dragging' : '') + (drop === i && drag !== null && drag !== i && drag !== i - 1 ? ' dropbefore' : '') + (drop === i + 1 && i === cols.length - 1 && drag !== null && drag !== i ? ' dropafter' : '')}
>
            {!focus && (
              <button type="button" className="colgrip" title={tr('Kéo để đổi thứ tự (hoặc dùng phím ↑ ↓)')}
                aria-label={tr('Đổi thứ tự cột {n}: kéo, hoặc phím mũi tên lên xuống', { n: i + 1 })}
                onPointerDown={(e) => startDrag(e, i)}
                onKeyDown={(e) => {
                  if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return
                  e.preventDefault()
                  const to = i + (e.key === 'ArrowUp' ? -1 : 1)
                  moveTo(i, to)
                  // keep the keyboard on the moved column's handle
                  requestAnimationFrame(() => (document.querySelectorAll<HTMLButtonElement>('.coleditor .colgrip')[Math.max(0, Math.min(to, cols.length - 1))])?.focus())
                }}>⋮⋮</button>
            )}
            <div className="colmain">
              <button className="colicon" title={tr('Đổi icon')} aria-label={tr('Icon của cột {n}', { n: i + 1 })} onClick={(e) => setIconFor({ i, x: e.clientX, y: e.clientY + 12 })}>{c.icon || TYPE_GLYPHS[c.type]}</button>
              <input className="colname" aria-label={tr('Tên cột {n}', { n: i + 1 })} value={c.name} onChange={(e) => set(i, { name: e.target.value })} />
              <select aria-label={tr('Kiểu cột {n}', { n: i + 1 })} value={c.type} onChange={(e) => setCols(cols.map((x, j) => (j === i ? retype(x, e.target.value as ColumnType) : x)))}>
                {typeGroups().map(([g, list]) => (
                  <optgroup key={g} label={g}>
                    {list.map((t) => <option key={t} value={t}>{TYPE_GLYPHS[t]}  {typeLabel(t)}</option>)}
                  </optgroup>
                ))}
              </select>
              <input aria-label={tr('Giá trị mặc định của cột {n}', { n: i + 1 })} placeholder={tr('Mặc định')} value={c.default ?? ''} disabled={isReadOnly(c) || c.type === 'relation' || c.type === 'files'}
                onChange={(e) => set(i, { default: e.target.value || undefined })} />
              <div className="colbtns">
                <label className="colhide" title={tr('Ẩn trên danh sách (bảng, Kanban, database trong trang)')}><input type="checkbox" aria-label={tr('Ẩn cột {n} trên danh sách', { n: i + 1 })} checked={hiddenInList(c)} onChange={(e) => setCols(cols.map((x, j) => (j === i ? setHidden(x, 'list', e.target.checked) : x)))} /> {tr('Ẩn ở danh sách')}</label>
                <label className="colhide" title={tr('Ẩn trong trang chi tiết của dòng')}><input type="checkbox" aria-label={tr('Ẩn cột {n} trong trang chi tiết', { n: i + 1 })} checked={hiddenInPage(c)} onChange={(e) => setCols(cols.map((x, j) => (j === i ? setHidden(x, 'page', e.target.checked) : x)))} /> {tr('Ẩn ở trang')}</label>
                {!focus && <>
                <button className="danger" aria-label={tr('Xoá cột {n}', { n: i + 1 })} onClick={() => setCols(cols.filter((_, j) => j !== i))}>{tr('Xoá')}</button>
                </>}
              </div>
            </div>
            {config(c, i)}
          </li>
        ))}
      </ul>
      <div className="row actions">
        {!focus && <button onClick={add}>{tr('+ Thêm cột')}</button>}
        <button className="primary" onClick={() => onSave(cols)} disabled={cols.length === 0}>{saveLabel}</button>
        {onCancel && <button onClick={onCancel}>{tr('Huỷ')}</button>}
      </div>
      {iconFor && <IconPicker x={iconFor.x} y={iconFor.y} current={cols[iconFor.i]?.icon} onClose={() => setIconFor(null)} onPick={(icon) => { set(iconFor.i, { icon: icon || undefined }); setIconFor(null) }} />}
      {cols.length > 0 && !focus && <p className="status">{tr('Xoá cột chỉ ẩn nó khỏi bảng; dữ liệu vẫn nằm trong các file .md.')}</p>}
    </div>
  )
}
