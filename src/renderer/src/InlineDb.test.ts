// @vitest-environment jsdom
import { describe, it, expect, afterEach } from 'vitest'
import { Editor as TipTap } from '@tiptap/core'
import { makeExtensions } from './Editor'
import { dbLinks, cellText } from './InlineDb'

const made: TipTap[] = []
afterEach(() => { while (made.length) made.pop()!.destroy() })
const make = (content: string) => { const e = new TipTap({ extensions: makeExtensions(), content }); made.push(e); return e }

describe('inline database', () => {
  it('finds a "▦ name" link that stands alone on its line', () => {
    const e = make('Mở đầu\n\n[▦ Việc](Vi%E1%BB%87c)\n\nCó [▦ khác](x) giữa dòng\n')
    const l = dbLinks(e.state.doc)
    expect(l).toHaveLength(1)
    expect(l[0].href).toBe('Vi%E1%BB%87c')
  })
  it('ignores ordinary links', () => {
    expect(dbLinks(make('[trang](A.md)\n').state.doc)).toHaveLength(0)
  })
  it('formats cells', () => {
    expect(cellText(true)).toBe('✓')
    expect(cellText(false)).toBe('')
    expect(cellText(3)).toBe('3')
    expect(cellText(undefined)).toBe('')
  })
})
