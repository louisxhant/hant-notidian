import { describe, it, expect } from 'vitest'
import { typeHits, unescapeMd } from './search'

describe('typeHits', () => {
  const dbs = [{ path: 'Work/Tasks', name: 'Việc cần làm' }]
  it('labels pages, database rows and matching databases', async () => {
    const out = await typeHits([
      { path: 'Work/Tasks/abc.md', title: 'Row', snippet: 'x' },
      { path: 'Work/Note.md', title: String.raw`\[TNK\] Note`, snippet: String.raw`a \[b\]` },
      { path: 'Top.md', title: 'Top', snippet: '' }
    ], 'viec', dbs)
    expect(out.map((h) => [h.kind, h.where, h.title])).toEqual([
      ['db', 'Work', 'Việc cần làm'],
      ['row', 'Việc cần làm', 'Row'],
      ['page', 'Work', '[TNK] Note'],
      ['page', '', 'Top']
    ])
    expect(out[2].snippet).toBe('a [b]')
  })
  it('unescapes markdown', () => expect(unescapeMd(String.raw`\*a\* \# b`)).toBe('*a* # b'))
})
