import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { tr } from './i18n'

const ICONS = [
  '📄', '📝', '📒', '📓', '📔', '📕', '📗', '📘', '📙', '📚', '🗂️', '📁', '📂', '🗃️', '🗄️', '📋',
  '📌', '📍', '📎', '🔖', '🏷️', '✅', '☑️', '✔️', '❗', '❓', '⭐', '🌟', '✨', '🔥', '💡', '🎯',
  '🚀', '🛠️', '🔧', '⚙️', '🧩', '🧪', '📊', '📈', '📉', '🧮', '💰', '💼', '🏢', '🏠', '🏗️', '🧱',
  '📅', '🗓️', '⏰', '⌛', '🕒', '📞', '✉️', '📧', '💬', '👥', '👤', '🤝', '🎓', '🧠', '❤️', '💚',
  '💙', '💜', '🟥', '🟧', '🟨', '🟩', '🟦', '🟪', '⬛', '⬜', '🔴', '🟠', '🟡', '🟢', '🔵', '🟣',
  '🌏', '🗺️', '✈️', '🚗', '🍜', '☕', '🎵', '🎮', '📷', '🎨', '📦', '🔒', '🔑', '⚠️', '🐞', '🌱'
]

/** Small popover to choose an emoji icon, type/paste any other one, or remove the icon. */
export function IconPicker({ x, y, current, onPick, onClose }: {
  x: number
  y: number
  current?: string
  onPick: (icon: string) => void
  onClose: () => void
}) {
  const ref = useRef<HTMLDivElement>(null)
  const [pos, setPos] = useState({ x, y })
  const [custom, setCustom] = useState('')

  useLayoutEffect(() => {
    const r = ref.current?.getBoundingClientRect()
    if (r) setPos({ x: Math.max(8, Math.min(x, window.innerWidth - r.width - 8)), y: Math.max(8, Math.min(y, window.innerHeight - r.height - 8)) })
  }, [x, y])
  useEffect(() => {
    const down = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node)) onClose() }
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.preventDefault(); onClose() } }
    window.addEventListener('mousedown', down)
    window.addEventListener('keydown', key, true)
    return () => { window.removeEventListener('mousedown', down); window.removeEventListener('keydown', key, true) }
  }, [onClose])

  const pick = (v: string) => { onClose(); onPick(v) }
  return (
    <div ref={ref} className="iconpicker" role="dialog" aria-label={tr('Chọn icon')} style={{ left: pos.x, top: pos.y }}>
      <div className="iconhead">
        <span>{tr('Chọn icon')}</span>
        {current && <button className="link" onClick={() => pick('')}>{tr('Xoá icon')}</button>}
      </div>
      <div className="icongrid">
        {ICONS.map((i) => <button key={i} aria-label={i} className={i === current ? 'on' : ''} onClick={() => pick(i)}>{i}</button>)}
      </div>
      <form className="iconcustom" onSubmit={(e) => { e.preventDefault(); if (custom.trim()) pick(custom.trim()) }}>
        <input value={custom} onChange={(e) => setCustom(e.target.value)} placeholder={tr('Hoặc gõ / dán một emoji (Win + .)')} aria-label={tr('Icon tuỳ chọn')} />
        <button type="submit" disabled={!custom.trim()}>{tr('Dùng')}</button>
      </form>
    </div>
  )
}
