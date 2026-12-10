import { useMemo } from 'react'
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

/** The places two versions of a text differ, line by line (the sync conflict screen, an HKB page saved over). */
export function DiffView({ a, b, onlyA, onlyB, rest = tr('xem ở hai khung bên dưới') }: { a: string; b: string; onlyA: string; onlyB: string; rest?: string }) {
  const diff = useMemo(() => compareLines(a, b), [a, b])
  return (
    <section className="diff">
      <h2>{tr('Chỗ khác nhau ({n})', { n: diff.hunks.length })}</h2>
      {diff.hunks.length ? (
        <>
          <p className="status">
            <span className="sg del">−</span> {onlyA} · <span className="sg add">+</span> {onlyB}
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
                {rows.length < h.lines.length && <div className="hunk-head">{tr('… còn {n} dòng nữa: {rest}', { n: h.lines.length - rows.length, rest })}</div>}
              </div>
            )
          })}
        </>
      ) : (
        <p className="status">{diff.whitespaceOnly ? tr('Hai bản chỉ khác kiểu xuống dòng hoặc khoảng trắng cuối dòng.') : tr('Hai bản giống hệt nhau.')}</p>
      )}
    </section>
  )
}
