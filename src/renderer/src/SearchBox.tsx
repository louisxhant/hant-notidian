import { useEffect, useRef, useState } from 'react'
import type { TypedHit, HitKind } from '../../main/search'
import { tr } from './i18n'

const KIND: Record<HitKind, [string, string]> = { page: ['📄', 'Trang'], row: ['☰', 'Dòng database'], db: ['▦', 'Database'] }

/** Snippet with the matched words (between U+0002 and U+0003) highlighted. */
function Snip({ text }: { text: string }) {
  return <>{text.split(/(\u0002[^\u0003]*\u0003)/).map((p, i) => (p.startsWith('\u0002') ? <mark key={i}>{p.slice(1, -1)}</mark> : p))}</>
}

/** Ctrl+K search, also used to pick a page for a link (`pagesOnly`: no databases). */
export function SearchBox({ onClose, onOpen, pagesOnly = false }: { onClose: () => void; onOpen: (path: string, kind: HitKind) => void; pagesOnly?: boolean }) {
  const [q, setQ] = useState('')
  const [hits, setHits] = useState<TypedHit[]>([])
  const [sel, setSel] = useState(0)
  const [err, setErr] = useState('')
  const input = useRef<HTMLInputElement>(null)

  useEffect(() => input.current?.focus(), [])

  useEffect(() => {
    let live = true
    const t = window.setTimeout(() => {
      window.api.search(q).then(
        (r) => { if (live) { setHits(pagesOnly ? r.filter((h) => h.kind !== 'db') : r); setSel(0); setErr('') } },
        (e) => { if (live) setErr((e as Error).message) }
      )
    }, 120)
    return () => { live = false; window.clearTimeout(t) }
  }, [q, pagesOnly])

  const onKey = (e: React.KeyboardEvent) => {
    if (e.key === 'Escape') onClose()
    else if (e.key === 'ArrowDown') { e.preventDefault(); setSel((s) => Math.min(s + 1, hits.length - 1)) }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setSel((s) => Math.max(s - 1, 0)) }
    else if (e.key === 'Enter' && hits[sel]) onOpen(hits[sel].path, hits[sel].kind)
  }

  return (
    <div className="overlay" onMouseDown={onClose}>
      <div className="searchbox" role="dialog" aria-label={tr('Tìm kiếm')} onMouseDown={(e) => e.stopPropagation()} onKeyDown={onKey}>
        <input ref={input} value={q} onChange={(e) => setQ(e.target.value)} placeholder={tr('Tìm trang, ghi chú, dòng database…')} aria-label={tr('Từ khoá')} />
        <ul role="listbox">
          {hits.map((h, i) => (
            <li key={h.path} role="option" aria-selected={i === sel}>
              <button className={i === sel ? 'sel' : ''} onClick={() => onOpen(h.path, h.kind)} onMouseEnter={() => setSel(i)}>
                <span className="hithead">
                  <span className="hitkind" aria-hidden="true">{KIND[h.kind][0]}</span>
                  <strong>{h.title}</strong>
                  <span className={`kindtag ${h.kind}`}>{h.kind === 'row' ? tr('Dòng của {db}', { db: h.where }) : tr(KIND[h.kind][1])}</span>
                </span>
                <span className="path">{h.path}</span>
                {h.snippet && <span className="snip"><Snip text={h.snippet} /></span>}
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
