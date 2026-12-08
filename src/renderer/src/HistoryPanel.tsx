import { useEffect, useState } from 'react'
import type { Version } from '../../main/history'
import { tr, locale } from './i18n'

export function HistoryPanel({ page, onRestore, onClose }: { page: string; onRestore: (id: string) => Promise<void>; onClose: () => void }) {
  const [versions, setVersions] = useState<Version[] | null>(null)
  const [sel, setSel] = useState<string | null>(null)
  const [text, setText] = useState('')
  const [err, setErr] = useState('')

  useEffect(() => {
    window.api.listVersions(page).then((v) => { setVersions(v); setSel(v[0]?.id ?? null) }, (e) => setErr((e as Error).message))
  }, [page])

  useEffect(() => {
    if (!sel) return setText('')
    let live = true
    window.api.readVersion(page, sel).then((t) => { if (live) setText(t) }, (e) => setErr((e as Error).message))
    return () => { live = false }
  }, [page, sel])

  return (
    <div className="overlay" onMouseDown={onClose}>
      <div className="history" role="dialog" aria-label={tr('Lịch sử phiên bản')} onMouseDown={(e) => e.stopPropagation()}>
        <header>
          <h2>{tr('Lịch sử phiên bản')}</h2>
          <button onClick={onClose} aria-label={tr('Đóng')}>✕</button>
        </header>
        <p className="status">{tr('Phiên bản cũ được giữ tối đa 20 bản mỗi trang, cách nhau ít nhất 10 phút, trong .workspace/history/.')}</p>
        {versions && versions.length === 0 && <p>{tr('Chưa có phiên bản cũ nào cho trang này.')}</p>}
        {versions && versions.length > 0 && (
          <div className="cols">
            <ul role="listbox" aria-label={tr('Các phiên bản')}>
              {versions.map((v) => (
                <li key={v.id} role="option" aria-selected={v.id === sel}>
                  <button className={v.id === sel ? 'sel' : ''} onClick={() => setSel(v.id)}>
                    {new Date(v.at).toLocaleString(locale())}
                    <span className="status"> · {tr('{n} byte', { n: v.size })}</span>
                  </button>
                </li>
              ))}
            </ul>
            <div>
              <pre aria-label={tr('Nội dung phiên bản')}>{text}</pre>
              <button
                className="primary"
                disabled={!sel}
                onClick={() => { if (sel && window.confirm(tr('Khôi phục phiên bản này? Nội dung hiện tại vẫn được giữ lại thành một phiên bản.'))) onRestore(sel).catch((e) => setErr((e as Error).message)) }}
              >{tr('Khôi phục bản này')}</button>
            </div>
          </div>
        )}
        {err && <p role="alert" className="status">{err}</p>}
      </div>
    </div>
  )
}
