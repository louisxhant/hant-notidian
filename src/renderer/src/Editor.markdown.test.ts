// @vitest-environment jsdom
import { describe, it, expect } from 'vitest'
import { Editor as TipTap } from '@tiptap/core'
import { makeExtensions, outlineOf } from './Editor'

const md = (e: TipTap) => (e.storage as any).markdown.getMarkdown() as string
const make = (content: string) => new TipTap({ extensions: makeExtensions(), content })

describe('markdown round trip', () => {
  it('keeps task lists with their checked state', () => {
    const e = make('- [ ] viết\n- [x] xong\n')
    expect(md(e)).toContain('- [ ] viết')
    expect(md(e)).toContain('- [x] xong')
    // tiptap-markdown writes a blank line between task items; still valid Markdown
  })
  it('toggling a task changes only that box', () => {
    const e = make('- [ ] a\n- [ ] b\n')
    e.commands.setTextSelection(4)
    let first = true
    e.state.doc.descendants((n, pos) => { if (first && n.type.name === 'taskItem') { first = false; e.view.dispatch(e.state.tr.setNodeMarkup(pos, undefined, { checked: true })) } })
    expect(md(e)).toContain('- [x] a')
    expect(md(e)).toContain('- [ ] b')
  })
  it('keeps code block language and plain markdown', () => {
    const e = make('# Tiêu đề\n\n```json\n{"a":1}\n```\n\n**đậm** và `code`\n')
    expect(md(e)).toContain('```json')
    expect(md(e)).toContain('**đậm**')
    expect(md(e)).toContain('`code`')
  })
  it('never writes html for underline-free documents', () => {
    expect(md(make('~~gạch~~ *nghiêng*'))).not.toContain('<')
  })
})

describe('outlineOf', () => {
  it('lists headings with level and position, skipping empty ones', () => {
    const e = make('# A\n\ntext\n\n## B\n\n### \n')
    const o = outlineOf(e as never)
    expect(o.map((h) => [h.level, h.text])).toEqual([[1, 'A'], [2, 'B']])
    expect(o[1].pos).toBeGreaterThan(o[0].pos)
  })
})
