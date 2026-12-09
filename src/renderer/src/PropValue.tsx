import { useState } from 'react'
import type { Column, Database } from '../../main/databases'
import { asList, isReadOnly, linkHref, valueText } from '../../main/proptypes'
import { tr } from './i18n'
import { OptionPicker } from './OptionPicker'

const isWeb = (f: string) => /^https?:\/\//i.test(f)

/** Chosen items as tags (each removable) and a menu to add one of the others. */
function MultiPick({ label, items, value, onChange, cls }: {
  label: string
  items: { value: string; label: string }[]
  value: string[]
  onChange: (v: string[]) => void
  cls?: (v: string) => string
}) {
  const name = (x: string) => items.find((i) => i.value === x)?.label ?? x
  const rest = items.filter((i) => !value.includes(i.value))
  return (
    <span className="multipick">
      {value.map((x) => (
        <span key={x} className={'tag ' + (cls?.(x) ?? '')}>
          {name(x)}
          <button aria-label={tr('Bỏ “{name}” khỏi {prop}', { name: name(x), prop: label })} onClick={() => onChange(value.filter((y) => y !== x))}>×</button>
        </span>
      ))}
      {rest.length > 0 && (
        <select aria-label={tr('Thêm vào {prop}', { prop: label })} value="" onChange={(e) => e.target.value && onChange([...value, e.target.value])}>
          <option value="">+</option>
          {rest.map((i) => <option key={i.value} value={i.value}>{i.label}</option>)}
        </select>
      )}
    </span>
  )
}

/** Files and links: each opens (a web link in the browser, a workspace file in its app); add by typing a path or URL. */
function FilesField({ label, value, onChange }: { label: string; value: string[]; onChange: (v: string[]) => void }) {
  const [draft, setDraft] = useState('')
  const add = () => {
    const t = draft.trim()
    if (!t) return
    setDraft('')
    if (!value.includes(t)) onChange([...value, t])
  }
  const open = (f: string) => { window.api.openFile(f).catch(() => window.api.reveal(f)) }
  return (
    <span className="multipick">
      {value.map((f) => (
        <span key={f} className="tag">
          <a href={isWeb(f) ? f : '#'} target="_blank" rel="noreferrer" title={f} onClick={(e) => { if (!isWeb(f)) { e.preventDefault(); open(f) } }}>
            {isWeb(f) ? f.replace(/^https?:\/\//i, '') : f.split('/').pop()}
          </a>
          <button aria-label={tr('Bỏ “{name}” khỏi {prop}', { name: f, prop: label })} onClick={() => onChange(value.filter((y) => y !== f))}>×</button>
        </span>
      ))}
      <input type="text" aria-label={tr('Thêm tệp hoặc liên kết vào {prop}', { prop: label })} placeholder={tr('+ đường dẫn hoặc URL')} value={draft}
        onChange={(e) => setDraft(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') add() }} onBlur={add} />
    </span>
  )
}

/**
 * The value of one property, editable when its type allows: used by the table cells and by the
 * property list of a row opened as a page.
 */
export function PropValue({ col: c, value: v, db, label, onSave, onPress, wrap = false, onAddOption, onEditProp }: {
  col: Column
  /** Select / multi-select: add a new option to the column (typed in the dropdown). */
  onAddOption?: (option: string) => Promise<void>
  /** Open the property's menu (the dropdown's "Edit property"). */
  onEditProp?: (x: number, y: number) => void
  /** Long text wraps onto more lines instead of scrolling inside one line. */
  wrap?: boolean
  value: unknown
  db: Pick<Database, 'relations'>
  label: string
  onSave: (v: unknown) => void
  onPress: () => void
}) {
  if (c.type === 'button') return <button className="propbtn" aria-label={`${label}: ${c.button?.label || c.name}`} onClick={onPress}>▶ {c.button?.label || c.name}</button>
  if (c.type === 'checkbox') return <input type="checkbox" aria-label={label} checked={Boolean(v)} onChange={(e) => onSave(e.target.checked)} />
  if (c.type === 'select' || c.type === 'status') {
    const cur = String(v ?? '')
    return <OptionPicker col={c} value={cur ? [cur] : []} label={label} onChange={(x) => onSave(x[0] ?? '')} onAddOption={onAddOption} onEditProp={onEditProp} />
  }
  if (c.type === 'multi_select') {
    return <OptionPicker col={c} value={asList(v)} label={label} onChange={onSave} onAddOption={onAddOption} onEditProp={onEditProp} />
  }
  if (c.type === 'relation') {
    const rows = db.relations?.[c.relation?.database ?? '']
    if (!rows) return <span className="status">{tr('(chưa chọn database liên kết)')}</span>
    // ids of rows that no longer exist are not shown
    const items = rows.map((r) => ({ value: r.id, label: r.title }))
    return <MultiPick label={label} items={items} value={asList(v).filter((id) => rows.some((r) => r.id === id))} onChange={onSave} />
  }
  if (c.type === 'files') return <FilesField label={label} value={asList(v)} onChange={onSave} />
  if (c.type === 'person') {
    const text = asList(v).join(', ')
    return <input type="text" aria-label={label} placeholder={tr('Tên, cách nhau bằng dấu phẩy')} defaultValue={text} key={text} onBlur={(e) => { if (e.target.value !== text) onSave(asList(e.target.value)) }} />
  }
  if (isReadOnly(c)) {
    const text = valueText(c, v)
    return <span className={'propro' + (text.startsWith('⚠') ? ' warn' : '')} aria-label={label} title={text}>{text}</span>
  }
  // text, number, date, url, email, phone, place
  const text = String(v ?? '')
  const href = linkHref(c, v)
  const input = (
    <input
      aria-label={label}
      type={c.type === 'number' ? 'number' : c.type === 'date' ? 'date' : c.type === 'email' ? 'email' : c.type === 'phone' ? 'tel' : 'text'}
      defaultValue={text}
      key={text}
      onBlur={(e) => { if (e.target.value !== text) onSave(e.target.value) }}
    />
  )
  if (wrap && (c.type === 'text' || c.type === 'place')) {
    // a textarea that grows with its text (field-sizing); Enter still ends the edit, values stay one line
    return (
      <textarea className="wraptext" rows={1} aria-label={label} defaultValue={text} key={text}
        onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); e.currentTarget.blur() } }}
        onBlur={(e) => { const nv = e.target.value.replace(/\s*\n\s*/g, ' '); if (nv !== text) onSave(nv) }} />
    )
  }
  if (c.type !== 'url' && c.type !== 'email' && c.type !== 'phone' && c.type !== 'place') return input
  return (
    <span className="proplink">
      {input}
      {href && <a href={href} target="_blank" rel="noreferrer" title={c.type === 'place' ? tr('Xem trên bản đồ') : href} aria-label={tr('Mở {name}', { name: label })}>{c.type === 'place' ? '⌖' : '↗'}</a>}
    </span>
  )
}
