import { useState } from 'react'
import { localToday } from '../../main/dbquery'
import type { Column, Row } from '../../main/databases'
import { groupRows } from '../../main/dbquery'
import { tr } from './i18n'

const titleOf = (cols: Column[], r: Row) => String(r.values[cols.find((c) => c.type === 'text')?.id ?? ''] ?? '') || tr('(không tên)')

/** Cards in one lane per option of a select column; drag a card (or use its menu) to change the value. */
export function Kanban({ columns, rows, by, onMove, onAdd, onOpen }: {
  onOpen?: (id: string) => void
  columns: Column[]
  rows: Row[]
  by: Column
  onMove: (rowId: string, value: string) => void
  onAdd: (value: string) => void
}) {
  const [over, setOver] = useState<string | null>(null)
  const lanes = groupRows(rows, by)
  const shown = columns.filter((c) => !c.hidden && c.id !== by.id && c.type !== 'text').slice(0, 3)
  return (
    <div className="kanban" role="list" aria-label={tr('Kanban theo {name}', { name: by.name })}>
      {lanes.map((l) => (
        <section key={l.key || '∅'} role="listitem" className={'lane' + (over === l.key ? ' over' : '')} aria-label={tr('{label}, {n} thẻ', { label: l.key === '' ? tr(l.label) : l.label, n: l.rows.length })}
          onDragOver={(e) => { e.preventDefault(); setOver(l.key) }} onDragLeave={() => setOver(null)}
          onDrop={(e) => { e.preventDefault(); setOver(null); const id = e.dataTransfer.getData('text/plain'); if (id) onMove(id, l.key) }}>
          <h3 className={`opt opt-${by.optionColors?.[l.key] ?? 'gray'}`}>{l.key === '' ? tr(l.label) : l.label} <span className="status">{l.rows.length}</span></h3>
          {l.rows.map((r) => (
            <article key={r.id} className="card" draggable onDragStart={(e) => e.dataTransfer.setData('text/plain', r.id)}>
              {onOpen ? <button className="cardtitle" onClick={() => onOpen(r.id)} title={tr('Mở thành trang')}>{titleOf(columns, r)}</button> : <strong>{titleOf(columns, r)}</strong>}
              {shown.map((c) => r.values[c.id] !== '' && r.values[c.id] !== undefined && <div key={c.id} className="status">{c.name}: {c.type === 'checkbox' ? (r.values[c.id] ? '✓' : '—') : String(r.values[c.id])}</div>)}
              <select aria-label={tr('Chuyển “{title}” tới', { title: titleOf(columns, r) })} value={String(r.values[by.id] ?? '')} onChange={(e) => onMove(r.id, e.target.value)}>
                <option value="">{tr('(trống)')}</option>
                {by.options?.map((o) => <option key={o} value={o}>{o}</option>)}
              </select>
            </article>
          ))}
          <button onClick={() => onAdd(l.key)}>{tr('+ Thêm')}</button>
        </section>
      ))}
    </div>
  )
}

/** Days of the month of `ym` ("2026-12") as weeks starting on Monday; null pads the first and last week. */
export function monthGrid(ym: string): (string | null)[][] {
  const [y, m] = ym.split('-').map(Number)
  const first = new Date(Date.UTC(y, m - 1, 1))
  const days = new Date(Date.UTC(y, m, 0)).getUTCDate()
  const lead = (first.getUTCDay() + 6) % 7
  const cells: (string | null)[] = Array(lead).fill(null)
  for (let d = 1; d <= days; d++) cells.push(`${ym}-${String(d).padStart(2, '0')}`)
  while (cells.length % 7) cells.push(null)
  return Array.from({ length: cells.length / 7 }, (_, i) => cells.slice(i * 7, i * 7 + 7))
}

export const shiftMonth = (ym: string, d: number): string => {
  const [y, m] = ym.split('-').map(Number)
  const t = new Date(Date.UTC(y, m - 1 + d, 1))
  return `${t.getUTCFullYear()}-${String(t.getUTCMonth() + 1).padStart(2, '0')}`
}

/** Month view: rows sit on the day in their date column; "+" on a day adds a row for it. */
export function Calendar({ columns, rows, by, onAdd, onOpen }: { columns: Column[]; rows: Row[]; by: Column; onAdd: (date: string) => void; onOpen?: (id: string) => void }) {
  const [ym, setYm] = useState(() => localToday().slice(0, 7))
  const weeks = monthGrid(ym)
  const undated = rows.filter((r) => !/^\d{4}-\d{2}-\d{2}/.test(String(r.values[by.id] ?? ''))).length
  return (
    <div className="calendar">
      <div className="row">
        <button aria-label={tr('Tháng trước')} onClick={() => setYm(shiftMonth(ym, -1))}>‹</button>
        <strong>{tr('Tháng {m}/{y}', { m: ym.slice(5), y: ym.slice(0, 4) })}</strong>
        <button aria-label={tr('Tháng sau')} onClick={() => setYm(shiftMonth(ym, 1))}>›</button>
        <button onClick={() => setYm(localToday().slice(0, 7))}>{tr('Hôm nay')}</button>
        <span className="status">{tr('theo cột “{name}”', { name: by.name })}{undated ? ' · ' + tr('{n} dòng chưa có ngày', { n: undated }) : ''}</span>
      </div>
      <table>
        <thead><tr>{['T2', 'T3', 'T4', 'T5', 'T6', 'T7', 'CN'].map((d) => <th key={d} scope="col">{tr(d)}</th>)}</tr></thead>
        <tbody>
          {weeks.map((w, i) => (
            <tr key={i}>
              {w.map((d, j) => (
                <td key={j} className="day">
                  {d && <>
                    <div className="status">{Number(d.slice(8))} <button aria-label={tr('Thêm dòng ngày {date}', { date: d })} onClick={() => onAdd(d)}>+</button></div>
                    {rows.filter((r) => String(r.values[by.id] ?? '').slice(0, 10) === d).map((r) => onOpen ? <button key={r.id} className="chip" onClick={() => onOpen(r.id)} title={tr('Mở thành trang')}>{titleOf(columns, r)}</button> : <div key={r.id} className="chip">{titleOf(columns, r)}</div>)}
                  </>}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}
