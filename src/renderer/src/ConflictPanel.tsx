import { useEffect, useMemo, useState } from 'react'
import { tr } from './i18n'
import { compareLines } from './lineDiff'

/** Rows shown per block of differences: a whole file shown as replaced would otherwise be 100k rows. */
const MAX_ROWS = 2000

/** The rows of a block shown when it is longer than MAX_ROWS, in order: up to half for removed lines, the rest for the
 * others (added and context lines), and what one share leaves unused goes to the other; so a block of lines replaced
 * whole still shows what the other machine wrote. */
export function clipRows<T extends { kind: string }>(lines: T[], max = MAX_ROWS): T[] {
  if (lines.length <= max) return lines
  // what one side leaves unused goes to the other: a block of added lines alone still shows `max` rows
  let nRemoved = 0
  for (const l of lines) if (l.kind === '-') nRemoved++
  const nOther = lines.length - nRemoved
  const half = Math.floor(max / 2)
  const removedQuota = Math.min(nRemoved, Math.max(half, max - nOther))
  const otherQuota = max - removedQuota
  let removed = 0
  let other = 0
  const out: T[] = []
  for (const l of lines) {
    if (l.kind === '-' ? removed++ < removedQuota : other++ < otherQuota) out.push(l)
  }
  return out
}

export interface Conflict { original: string; copy: string; machine: string }

export function ConflictPanel({ conflicts, onDone }: { conflicts: Conflict[]; onDone: () => void }) {
  const [sel, setSel] = useState<Conflict | null>(conflicts[0] ?? null)
  const [a, setA] = useState('')
  const [b, setB] = useState('')
  const [merged, setMerged] = useState('')
  const [err, setErr] = useState('')
  const [loaded, setLoaded] = useState(false)
  const diff = useMemo(() => (loaded ? compareLines(a, b) : null), [a, b, loaded])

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
      {diff && (
        <section className="diff">
          <h2>{tr('Chỗ khác nhau ({n})', { n: diff.hunks.length })}</h2>
          {diff.hunks.length ? (
            <>
              <p className="status">
                <span className="sg del">−</span> {tr('chỉ có ở bản hiện tại')} · <span className="sg add">+</span> {tr('chỉ có ở bản từ {machine}', { machine: sel.machine })}
                {diff.rough && <> · {tr('tệp dài khác nhiều chỗ: phần khác nhau hiện nguyên khối')}</>}
              </p>
              {diff.hunks.map((h, k) => {
                const first = h.lines.find((l) => l.a !== undefined)?.a
                const rows = clipRows(h.lines)
                return (
                  <div className="hunk" key={k}>
                    <div className="hunk-head">{first !== undefined ? tr('Từ dòng {n}', { n: first }) : tr('Cuối tệp')}</div>
                    {rows.map((l, i) => (
                      <div key={i} className={`dl${l.kind === '-' ? ' del' : l.kind === '+' ? ' add' : ''}`}>
                        <span className="ln">{l.a ?? ''}</span>
                        <span className="ln">{l.b ?? ''}</span>
                        <span className="sg">{l.kind === '-' ? '−' : l.kind === '+' ? '+' : ''}</span>
                        <span className="tx">{l.text || ' '}</span>
                      </div>
                    ))}
                    {rows.length < h.lines.length && <div className="hunk-head">{tr('… còn {n} dòng nữa: xem ở hai khung bên dưới', { n: h.lines.length - rows.length })}</div>}
                  </div>
                )
              })}
            </>
          ) : (
            <p className="status">{diff.whitespaceOnly ? tr('Hai bản chỉ khác kiểu xuống dòng hoặc khoảng trắng cuối dòng.') : tr('Hai bản giống hệt nhau.')}</p>
          )}
        </section>
      )}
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
