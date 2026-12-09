import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { Column } from '../../main/databases'
import { STATUS_GROUPS, optionsOf, statusGroupOf } from '../../main/proptypes'
import { tr } from './i18n'

/** An option as a coloured pill (Notion style); a status pill has a dot. */
export function Pill({ col, value, onRemove }: { col: Column; value: string; onRemove?: () => void }) {
  return (
    <span className={`pill opt-${col.optionColors?.[value] ?? 'gray'}${col.type === 'status' ? ' dot' : ''}`}>
      <span className="pilltext">{value}</span>
      {onRemove && (
        <button type="button" className="pillx" aria-label={tr('Bỏ “{name}” khỏi {prop}', { name: value, prop: col.name })}
          onMouseDown={(e) => e.preventDefault()} onClick={(e) => { e.stopPropagation(); onRemove() }}>×</button>
      )}
    </span>
  )
}

const OPTION_CYCLE = ['blue', 'green', 'orange', 'purple', 'red', 'gray']

/** Add an option typed in a dropdown to its column, with the next colour in turn. */
export async function addOptionTo(path: string, columns: Column[], c: Column, o: string): Promise<void> {
  const opts = optionsOf(c)
  const color = OPTION_CYCLE[opts.length % OPTION_CYCLE.length]
  await window.api.updateSchema(path, columns.map((x) => (x.id === c.id ? { ...x, options: [...opts, o], optionColors: { ...x.optionColors, [o]: color } } : x)))
}

/** Fold accents and case, so "dang" finds "Đang làm". */
const fold = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/đ/g, 'd').replace(/Đ/g, 'D').toLowerCase()

/**
 * Select / status / multi-select value: pills in the cell; a click opens a Notion-like dropdown with a
 * search box (that can also create an option), the options as pills (status grouped), and "Edit property".
 */
export function OptionPicker({ col: c, value, label, onChange, onAddOption, onEditProp }: {
  col: Column
  value: string[]
  label: string
  onChange: (v: string[]) => void
  /** Add a new option to the column (select / multi-select); without it options cannot be created here. */
  onAddOption?: (option: string) => Promise<void>
  /** Open the property's menu at a screen position. */
  onEditProp?: (x: number, y: number) => void
}) {
  const multi = c.type === 'multi_select'
  const [open, setOpen] = useState<{ x: number; y: number; w: number } | null>(null)
  const [q, setQ] = useState('')
  const [active, setActive] = useState(0)
  const anchor = useRef<HTMLButtonElement>(null)
  const pop = useRef<HTMLDivElement>(null)
  const input = useRef<HTMLInputElement>(null)

  const opts = optionsOf(c)
  const shown = useMemo(() => opts.filter((o) => fold(o).includes(fold(q.trim()))), [opts, q])
  const canCreate = !!onAddOption && c.type !== 'status' && q.trim() !== '' && !opts.some((o) => o.toLowerCase() === q.trim().toLowerCase())
  // the rows of the list in display order: status options by group, then "create"
  const groups: { key: string; label?: string; items: string[] }[] = c.type === 'status'
    ? STATUS_GROUPS.map(([g, l]) => ({ key: g, label: tr(l), items: shown.filter((o) => statusGroupOf(c, o) === g) })).filter((g) => g.items.length)
    : [{ key: 'all', items: shown }]
  const flat = groups.flatMap((g) => g.items)
  const total = flat.length + (canCreate ? 1 : 0)

  const show = () => {
    const r = anchor.current!.getBoundingClientRect()
    setQ('')
    setActive(0)
    // never wider than the window (a widened column in a narrowed window)
    setOpen({ x: r.left, y: r.top, w: Math.min(Math.max(r.width, 260), window.innerWidth - 16) })
  }
  const close = () => { setOpen(null); anchor.current?.focus() }

  useEffect(() => {
    if (!open) return
    input.current?.focus()
    const down = (e: MouseEvent) => { if (!pop.current?.contains(e.target as Node) && !anchor.current?.contains(e.target as Node)) setOpen(null) }
    document.addEventListener('mousedown', down)
    return () => document.removeEventListener('mousedown', down)
  }, [open])
  // keep the dropdown on screen: flip above the cell when there is no room below
  useLayoutEffect(() => {
    const el = pop.current
    if (!open || !el) return
    const h = el.offsetHeight
    const below = open.y + h <= window.innerHeight - 8
    el.style.top = `${below ? open.y : Math.max(8, window.innerHeight - h - 8)}px`
    el.style.left = `${Math.max(8, Math.min(open.x, window.innerWidth - el.offsetWidth - 8))}px`
  })

  // keyboard navigation keeps the active row visible in a long list
  useEffect(() => {
    pop.current?.querySelector('.optrow.active')?.scrollIntoView({ block: 'nearest' })
  }, [active, open])

  const choose = (o: string) => {
    if (multi) onChange(value.includes(o) ? value.filter((x) => x !== o) : [...value, o])
    else { onChange(value[0] === o ? [] : [o]); close() }
    setQ('')
  }
  const create = async () => {
    const o = q.trim()
    if (!o || !onAddOption) return
    await onAddOption(o)
    if (multi) onChange([...value, o])
    else { onChange([o]); close() }
    setQ('')
  }
  const key = (e: React.KeyboardEvent) => {
    // Enter that confirms an IME composition (Japanese, Vietnamese Telex...) is not a choice
    if (e.nativeEvent.isComposing || e.keyCode === 229) return
    if (e.key === 'Escape') { e.preventDefault(); close(); return }
    // other buttons in the dropdown (remove a pill, Edit property) keep their own Enter / Space
    if (e.target !== input.current) return
    if (e.key === 'ArrowDown') { e.preventDefault(); setActive((a) => Math.max(0, Math.min(a + 1, total - 1))) }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setActive((a) => Math.max(a - 1, 0)) }
    else if (e.key === 'Enter') {
      e.preventDefault()
      if (active >= 0 && active < flat.length) choose(flat[active])
      else if (active === flat.length && canCreate) void create()
    } else if (e.key === 'Backspace' && !q && value.length) onChange(value.slice(0, -1))
  }

  let i = -1
  const item = (o: string) => {
    i++
    const n = i
    return (
      <button key={o} type="button" role="option" aria-selected={value.includes(o)} className={'optrow' + (n === active ? ' active' : '')}
        onMouseEnter={() => setActive(n)} onClick={() => choose(o)}>
        <Pill col={c} value={o} />
        {value.includes(o) && <span className="optcheck" aria-hidden="true">✓</span>}
      </button>
    )
  }

  return (
    <>
      <button ref={anchor} type="button" className="optcell" aria-label={label} aria-haspopup="listbox" aria-expanded={!!open}
        onClick={() => (open ? close() : show())}>
        {value.length ? value.map((o) => <Pill key={o} col={c} value={o} />) : <span className="optempty" aria-hidden="true" />}
      </button>
      {open && (
        <div ref={pop} className="optpop" style={{ left: open.x, top: open.y, minWidth: open.w }} role="dialog" aria-label={label} onKeyDown={key}>
          <div className="optsearch">
            {value.map((o) => <Pill key={o} col={c} value={o} onRemove={() => onChange(value.filter((x) => x !== o))} />)}
            <input ref={input} value={q} onChange={(e) => { setQ(e.target.value); setActive(0) }}
              aria-label={tr('Tìm hoặc tạo lựa chọn')} placeholder={value.length ? '' : onAddOption && c.type !== 'status' ? tr('Tìm hoặc tạo lựa chọn') : tr('Tìm lựa chọn')} />
          </div>
          <div className="optlist" role="listbox" aria-multiselectable={multi}>
            {!canCreate && flat.length === 0 && <p className="opthint">{tr('Không có lựa chọn nào')}</p>}
            {!q && flat.length > 0 && c.type !== 'status' && <p className="opthint">{multi ? tr('Chọn một hoặc nhiều lựa chọn') : tr('Chọn một lựa chọn')}</p>}
            {groups.map((g) => (
              <div key={g.key} className="optgroup">
                {g.label && <p className="opthint">{g.label}</p>}
                {g.items.map(item)}
              </div>
            ))}
            {canCreate && (
              <button type="button" className={'optrow' + (active === flat.length ? ' active' : '')} onMouseEnter={() => setActive(flat.length)} onClick={() => void create()}>
                <span className="optcreate">{tr('Tạo')}</span> <Pill col={c} value={q.trim()} />
              </button>
            )}
          </div>
          {onEditProp && (
            <button type="button" className="optedit" onClick={(e) => { const r = e.currentTarget.getBoundingClientRect(); setOpen(null); onEditProp(r.left, r.bottom + 4) }}>
              <span aria-hidden="true">⚙</span> {tr('Sửa thuộc tính')}
            </button>
          )}
        </div>
      )}
    </>
  )
}
