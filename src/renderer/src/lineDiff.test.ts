import { describe, it, expect } from 'vitest'
import { compareLines } from './lineDiff'

const show = (first: string, second: string) =>
  compareLines(first, second).hunks.map((h) => h.lines.map((l) => `${l.kind}${l.a ?? '.'}/${l.b ?? '.'} ${l.text}`))

describe('line comparison', () => {
  const base = Array.from({ length: 30 }, (_, i) => `dòng ${i + 1}`)

  it('shows each change with a few lines around it, and line numbers in both versions', () => {
    const other = [...base]
    other[4] = 'sửa 5'
    other.splice(20, 0, 'thêm')
    other.splice(28, 1) // "dòng 28"
    const h = show(base.join('\n'), other.join('\n'))
    expect(h).toHaveLength(3)
    expect(h[0]).toEqual([' 2/2 dòng 2', ' 3/3 dòng 3', ' 4/4 dòng 4', '-5/. dòng 5', '+./5 sửa 5', ' 6/6 dòng 6', ' 7/7 dòng 7', ' 8/8 dòng 8'])
    expect(h[1]).toContain('+./21 thêm')
    expect(h[2]).toContain('-28/. dòng 28')
  })

  it('puts changes close together in one block', () => {
    const other = [...base]
    other[9] = 'X'
    other[13] = 'Y'
    const h = show(base.join('\n'), other.join('\n'))
    expect(h).toHaveLength(1)
    expect(h[0][0]).toBe(' 7/7 dòng 7')
    expect(h[0].at(-1)).toBe(' 17/17 dòng 17')
  })

  it('tells versions that differ only in line endings or trailing spaces from identical ones', () => {
    expect(compareLines('a\r\nb  ', 'a\nb')).toMatchObject({ hunks: [], whitespaceOnly: true })
    expect(compareLines('a\nb', 'a\nb')).toMatchObject({ hunks: [], whitespaceOnly: false })
  })

  it('handles an empty side and additions at the end', () => {
    expect(show('', 'a')).toEqual([['-1/. ', '+./1 a']])
    expect(show('a', 'a\nb')).toEqual([[' 1/1 a', '+./2 b']])
  })

  it('stays fast on long files that differ everywhere, showing the differing part as replaced', () => {
    const x = Array.from({ length: 5000 }, (_, i) => `a${i}`).join('\n')
    const y = Array.from({ length: 5000 }, (_, i) => `b${i}`).join('\n')
    const t = Date.now()
    const c = compareLines(x, y)
    expect(Date.now() - t).toBeLessThan(2000)
    expect(c.rough).toBe(true)
    expect(c.hunks[0].lines.filter((l) => l.kind === '-')).toHaveLength(5000)
  })

  it('compares very long changes without overflowing the stack', () => {
    const big = Array.from({ length: 150_000 }, (_, i) => `x${i}`).join('\n')
    expect(compareLines('', big).hunks[0].lines).toHaveLength(150_001)
    const other = Array.from({ length: 120_000 }, (_, i) => `y${i}`).join('\n')
    expect(compareLines(other, big).rough).toBe(true)
  })
})

describe('long blocks of differences', () => {
  it('show rows from both versions when cut short', async () => {
    const { clipRows } = await import('./ConflictPanel')
    const lines = [...Array.from({ length: 3000 }, () => ({ kind: '-' })), ...Array.from({ length: 3000 }, () => ({ kind: '+' }))]
    const shown = clipRows(lines, 2000)
    expect(shown.filter((l) => l.kind === '-')).toHaveLength(1000)
    expect(shown.filter((l) => l.kind === '+')).toHaveLength(1000)
    expect(clipRows(lines.slice(0, 10), 2000)).toHaveLength(10)
    // one side short or absent: the other gets what it leaves
    const added = Array.from({ length: 5000 }, () => ({ kind: '+' }))
    expect(clipRows(added, 2000)).toHaveLength(2000)
    expect(clipRows([...lines.slice(0, 100), ...added], 2000).filter((l) => l.kind === '-')).toHaveLength(100)
    expect(clipRows([...lines.slice(0, 100), ...added], 2000)).toHaveLength(2000)
    const mix = [...lines.slice(0, 1500), ...added.slice(0, 600)]
    expect(clipRows(mix, 2000).filter((l) => l.kind === '+')).toHaveLength(600)
    expect(clipRows(mix, 2000)).toHaveLength(2000)
    expect(clipRows(lines.slice(0, 3000), 2000)).toHaveLength(2000)
  })
})
