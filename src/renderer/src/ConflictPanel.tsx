import { useEffect, useState } from 'react'

export interface Conflict { original: string; copy: string; machine: string }

export function ConflictPanel({ conflicts, onDone }: { conflicts: Conflict[]; onDone: () => void }) {
  const [sel, setSel] = useState<Conflict | null>(conflicts[0] ?? null)
  const [a, setA] = useState('')
  const [b, setB] = useState('')
  const [merged, setMerged] = useState('')
  const [err, setErr] = useState('')

  useEffect(() => {
    if (!sel) return
    let live = true
    Promise.all([window.api.readRaw(sel.original), window.api.readRaw(sel.copy)]).then(([x, y]) => {
      if (!live) return
      setA(x); setB(y); setMerged(x); setErr('')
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

  if (!sel) return <div className="doc status">Không còn xung đột.</div>

  return (
    <div className="doc conflict">
      <h1>Xung đột đồng bộ OneDrive ({conflicts.length})</h1>
      <label>
        Trang:{' '}
        <select value={sel.copy} onChange={(e) => setSel(conflicts.find((c) => c.copy === e.target.value) ?? null)}>
          {conflicts.map((c) => <option key={c.copy} value={c.copy}>{c.original} ← {c.machine}</option>)}
        </select>
      </label>
      <div className="cols">
        <section>
          <h2>Bản hiện tại</h2>
          <pre>{a}</pre>
          <button onClick={() => resolve('keep-original')}>Giữ bản hiện tại</button>
        </section>
        <section>
          <h2>Bản từ {sel.machine}</h2>
          <pre>{b}</pre>
          <button onClick={() => resolve('keep-copy')}>Giữ bản này</button>
        </section>
      </div>
      <h2>Gộp thủ công</h2>
      <textarea aria-label="Nội dung đã gộp" value={merged} onChange={(e) => setMerged(e.target.value)} rows={12} />
      <button onClick={() => resolve('merged')}>Lưu bản gộp</button>
      <p className="status">Bản không được chọn được chuyển vào .workspace/conflicts/, không bị xoá.</p>
      {err && <p role="alert" className="status">{err}</p>}
    </div>
  )
}
