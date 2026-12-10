/** A line of a line-by-line comparison: in both versions (' '), only in the first ('-'), only in the second ('+'). */
export interface DiffLine { kind: ' ' | '-' | '+'; text: string; a?: number; b?: number } // a, b: 1-based line numbers
export interface Hunk { lines: DiffLine[] }
export interface Comparison {
  hunks: Hunk[]
  /** the versions differ only in line endings or spaces at the end of lines */
  whitespaceOnly: boolean
  /** too long to compare line by line: the middle part is shown as replaced whole */
  rough: boolean
}

/** Above this many cells (lines × lines of the part that differs) the comparison is rough instead of slow. */
const MAX_CELLS = 4_000_000

export function compareLines(first: string, second: string, context = 3): Comparison {
  const a = first.split(/\r?\n/)
  const b = second.split(/\r?\n/)
  const same = (x: string, y: string) => x.trimEnd() === y.trimEnd()
  // the parts both share at the start and the end need no table: a typical conflict differs in a few places
  let start = 0
  while (start < a.length && start < b.length && same(a[start], b[start])) start++
  let endA = a.length
  let endB = b.length
  while (endA > start && endB > start && same(a[endA - 1], b[endB - 1])) { endA--; endB-- }
  const ops: DiffLine[] = []
  for (let i = 0; i < start; i++) ops.push({ kind: ' ', text: a[i], a: i + 1, b: i + 1 })
  const n = endA - start
  const m = endB - start
  let rough = false
  if (n && m && n * m > MAX_CELLS) {
    rough = true
    for (let i = start; i < endA; i++) ops.push({ kind: '-', text: a[i], a: i + 1 })
    for (let j = start; j < endB; j++) ops.push({ kind: '+', text: b[j], b: j + 1 })
  } else if (n || m) {
    // longest common subsequence, filled from the end so the walk below goes forward
    const w = m + 1
    const t = new Uint32Array((n + 1) * w)
    for (let i = n - 1; i >= 0; i--)
      for (let j = m - 1; j >= 0; j--)
        t[i * w + j] = same(a[start + i], b[start + j]) ? t[(i + 1) * w + j + 1] + 1 : Math.max(t[(i + 1) * w + j], t[i * w + j + 1])
    let i = 0
    let j = 0
    while (i < n || j < m) {
      if (i < n && j < m && same(a[start + i], b[start + j])) { ops.push({ kind: ' ', text: a[start + i], a: start + i + 1, b: start + j + 1 }); i++; j++ }
      else if (j < m && (i === n || t[i * w + j + 1] >= t[(i + 1) * w + j])) { ops.push({ kind: '+', text: b[start + j], b: start + j + 1 }); j++ }
      else { ops.push({ kind: '-', text: a[start + i], a: start + i + 1 }); i++ }
    }
  }
  for (let i = endA, j = endB; i < a.length; i++, j++) ops.push({ kind: ' ', text: a[i], a: i + 1, b: j + 1 })
  // removed lines before added ones within a run of changes: reads as "this became that"
  for (let s = 0; s < ops.length; ) {
    if (ops[s].kind === ' ') { s++; continue }
    let e = s
    while (e < ops.length && ops[e].kind !== ' ') e++
    const run = ops.slice(s, e)
    ops.splice(s, e - s, ...run.filter((o) => o.kind === '-'), ...run.filter((o) => o.kind === '+'))
    s = e
  }
  // hunks: the changes with `context` lines around them; changes closer than that share a hunk
  const hunks: Hunk[] = []
  let cur: Hunk | null = null
  let lastChange = -Infinity
  ops.forEach((o, k) => {
    if (o.kind === ' ') return
    const from = Math.max(0, k - context, lastChange + context + 1)
    if (!cur || k - lastChange > 2 * context + 1) {
      if (cur) cur.lines.push(...ops.slice(lastChange + 1, Math.min(ops.length, lastChange + context + 1)))
      cur = { lines: [] }
      hunks.push(cur)
      cur.lines.push(...ops.slice(from, k + 1))
    } else cur.lines.push(...ops.slice(lastChange + 1, k + 1))
    lastChange = k
  })
  if (cur) (cur as Hunk).lines.push(...ops.slice(lastChange + 1, Math.min(ops.length, lastChange + context + 1)))
  return { hunks, whitespaceOnly: !hunks.length && first !== second, rough }
}
