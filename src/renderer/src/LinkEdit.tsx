import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { tr } from './i18n'

/**
 * Right-click on a link: change its text and its address. Enter or a click outside keeps the change,
 * Escape leaves the link as it was; an empty address turns the link back into plain text.
 */
export function LinkEdit({ x, y, label, href, wiki, onSave, onClose }: {
  x: number
  y: number
  label: string
  href: string
  /** A [[wiki link]]: the address is a page name. */
  wiki?: boolean
  onSave: (label: string, href: string) => void
  onClose: () => void
}) {
  const ref = useRef<HTMLFormElement>(null)
  const first = useRef<HTMLInputElement>(null)
  const [l, setL] = useState(label)
  const [h, setH] = useState(href)
  const [pos, setPos] = useState({ x, y })
  const done = useRef(false)
  const save = () => {
    if (done.current) return
    done.current = true
    if (l !== label || h !== href) onSave(l, h)
    onClose()
  }
  const cancel = () => { done.current = true; onClose() }
  // a click outside keeps what was typed (Escape is handled on the form, so it cancels instead)
  const saveRef = useRef(save)
  saveRef.current = save
  useEffect(() => {
    const down = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node)) saveRef.current() }
    document.addEventListener('mousedown', down)
    return () => document.removeEventListener('mousedown', down)
  }, [])
  useLayoutEffect(() => {
    const r = ref.current?.getBoundingClientRect()
    if (r) setPos({ x: Math.max(8, Math.min(x, window.innerWidth - r.width - 8)), y: Math.max(8, Math.min(y, window.innerHeight - r.height - 8)) })
    first.current?.select()
  }, [x, y])
  useEffect(() => { first.current?.focus() }, [])

  return (
    <form ref={ref} className="linkedit" role="dialog" aria-label={tr('Sửa liên kết')} style={{ left: pos.x, top: pos.y }}
      onSubmit={(e) => { e.preventDefault(); save() }}
      onKeyDown={(e) => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); cancel() } }}>
      <label>
        <span>{tr('Chữ hiển thị')}</span>
        <input ref={first} value={l} onChange={(e) => setL(e.target.value)} placeholder={h} />
      </label>
      <label>
        <span>{wiki ? tr('Tên trang') : tr('Liên kết')}</span>
        <input value={h} onChange={(e) => setH(e.target.value)} placeholder={wiki ? tr('Tên trang') : 'https://'} />
      </label>
      <div className="linkeditbtns">
        <button type="button" className="danger" onClick={() => { done.current = true; onSave(l || label, ''); onClose() }}>{tr('Gỡ liên kết')}</button>
        <span />
        <button type="button" onClick={cancel}>{tr('Huỷ')}</button>
        <button type="submit" className="primary">{tr('Lưu')}</button>
      </div>
    </form>
  )
}
