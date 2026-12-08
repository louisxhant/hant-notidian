import { useEffect, useRef, useState } from 'react'
import type { SearchHit } from '../../main/search'
import { tr } from './i18n'

export function SearchBox({ onClose, onOpen }: { onClose: () => void; onOpen: (path: string) => void }) {
  const [q, setQ] = useState('')
  const [hits, setHits] = useState<SearchHit[]>([])
  const [sel, setSel] = useState(0)
  const [err, setErr] = useState('')
  const input = useRef<HTMLInputElement>(null)

  useEffect(() => input.current?.focus(), [])

  useEffect(() => {
    let live = true
    const t = window.setTimeout(() => {
      window.api.search(q).then(
        (r) => { if (live) { setHits(r); setSel(0); setErr('') } },
        (e) => { if (live) setErr((e as Error).message) }
      )
    }, 120)
    return () => { live = false; window.clearTimeout(t) }
  }, [q])

  const onKey = (e: React.KeyboardEvent) => {
    if (e.key === 'Escape') onClose()
    else if (e.key === 'ArrowDown') { e.preventDefault(); setSel((s) => Math.min(s + 1, hits.length - 1)) }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setSel((s) => Math.max(s - 1, 0)) }
    else if (e.key === 'Enter' && hits[sel]) onOpen(hits[sel].path)
  }

  return (
    <div className="overlay" onMouseDown={onClose}>
      <div className="searchbox" role="dialog" aria-label={tr('Tìm kiếm')} onMouseDown={(e) => e.stopPropagation()} onKeyDown={onKey}>
        <input ref={input} value={q} onChange={(e) => setQ(e.target.value)} placeholder={tr('Tìm trang, ghi chú, dòng database…')} aria-label={tr('Từ khoá')} />
        <ul role="listbox">
          {hits.map((h, i) => (
            <li key={h.path} role="option" aria-selected={i === sel}>
              <button className={i === sel ? 'sel' : ''} onClick={() => onOpen(h.path)} onMouseEnter={() => setSel(i)}>
                <strong>{h.title}</strong>
                <span className="path">{h.path}</span>
                <span className="snip">{h.snippet}</span>
              </button>
            </li>
          ))}
        </ul>
        {q.trim() && !hits.length && !err && <p className="status">{tr('Không có kết quả.')}</p>}
        {err && <p role="alert" className="status">{err}</p>}
      </div>
    </div>
  )
}
