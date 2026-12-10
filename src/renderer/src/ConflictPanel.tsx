import { useEffect, useState } from 'react'
import { tr } from './i18n'
import { DiffView } from './DiffView'

export interface Conflict { original: string; copy: string; machine: string }

export function ConflictPanel({ conflicts, onDone }: { conflicts: Conflict[]; onDone: () => void }) {
  const [sel, setSel] = useState<Conflict | null>(conflicts[0] ?? null)
  const [a, setA] = useState('')
  const [b, setB] = useState('')
  const [merged, setMerged] = useState('')
  const [err, setErr] = useState('')
  const [loaded, setLoaded] = useState(false)

  useEffect(() => {
    if (!sel) return
    let live = true
    setLoaded(false)
    Promise.all([window.api.readRaw(sel.original), window.api.readRaw(sel.copy)]).then(([x, y]) => {
      if (!live) return
      setA(x); setB(y); setMerged(x); setErr(''); setLoaded(true)
    })
    return () => { live = false }
  }, [sel])

  useEffect(() => {
    if (!sel || !conflicts.some((c) => c.copy === sel.copy)) setSel(conflicts[0] ?? null)
  }, [conflicts, sel])

  const resolve = async (how: 'keep-original' | 'keep-copy' | 'merged') => {
    if (!sel) return
    try {
      await window.api.resolveConflict(sel, how, how === 'merged' ? merged : undefined)
      onDone()
    } catch (e) {
      setErr((e as Error).message)
    }
  }

  if (!sel) return <div className="doc status">{tr('Không còn xung đột.')}</div>

  return (
    <div className="doc conflict">
      <h1>{tr('Xung đột đồng bộ OneDrive ({n})', { n: conflicts.length })}</h1>
      <label>
        {tr('Trang:')}{' '}
        <select value={sel.copy} onChange={(e) => setSel(conflicts.find((c) => c.copy === e.target.value) ?? null)}>
          {conflicts.map((c) => <option key={c.copy} value={c.copy}>{c.original} ← {c.machine}</option>)}
        </select>
      </label>
      {loaded && <DiffView a={a} b={b} onlyA={tr('chỉ có ở bản hiện tại')} onlyB={tr('chỉ có ở bản từ {machine}', { machine: sel.machine })} />}
      <div className="cols">
        <section>
          <h2>{tr('Bản hiện tại')}</h2>
          <pre>{a}</pre>
          <button onClick={() => resolve('keep-original')}>{tr('Giữ bản hiện tại')}</button>
        </section>
        <section>
          <h2>{tr('Bản từ {machine}', { machine: sel.machine })}</h2>
          <pre>{b}</pre>
          <button onClick={() => resolve('keep-copy')}>{tr('Giữ bản này')}</button>
        </section>
      </div>
      <h2>{tr('Gộp thủ công')}</h2>
      <textarea aria-label={tr('Nội dung đã gộp')} value={merged} onChange={(e) => setMerged(e.target.value)} rows={12} />
      <button onClick={() => resolve('merged')}>{tr('Lưu bản gộp')}</button>
      <p className="status">{tr('Bản không được chọn được chuyển vào .workspace/conflicts/, không bị xoá.')}</p>
      {err && <p role="alert" className="status">{err}</p>}
    </div>
  )
}
