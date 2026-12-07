import type { OutlineItem } from './Editor'

export function TocPanel({ items, onJump }: { items: OutlineItem[]; onJump: (pos: number) => void }) {
  if (!items.length) return null
  return (
    <nav className="toc" aria-label="Mục lục">
      <h2>Mục lục</h2>
      {items.map((h) => (
        <button key={h.pos} style={{ paddingLeft: (h.level - 1) * 12 }} onClick={() => onJump(h.pos)}>{h.text}</button>
      ))}
    </nav>
  )
}
