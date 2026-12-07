// @vitest-environment jsdom
import { describe, it, expect, afterEach } from 'vitest'
import { Editor as TipTap } from '@tiptap/core'
import { makeExtensions, outlineOf, toMarkdown } from './Editor'
import { resolveFromPage } from '../../main/linkpaths'

const md = (e: TipTap) => (e.storage as any).markdown.getMarkdown() as string
// editors are destroyed after each test: their pending timers must not outlive the jsdom window
const made: TipTap[] = []
const track = (e: TipTap) => (made.push(e), e)
afterEach(() => { while (made.length) made.pop()!.destroy() })
const make = (content: string) => track(new TipTap({ extensions: makeExtensions(), content }))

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

describe('links and images', () => {
  it('keeps [[wiki]] links as written', () => {
    const e = make('xem [[Kế hoạch]] nhé, [[Họp|buổi họp]] và [a] riêng')
    expect(toMarkdown(e)).toContain('xem [[Kế hoạch]] nhé, [[Họp|buổi họp]] và')
    expect(toMarkdown(e)).toContain('\\[a\\]') // a single bracket is still escaped
  })
  it('keeps the image path relative in markdown but loadable in the DOM', () => {
    const e = track(new TipTap({ extensions: makeExtensions('Dự án/T.md'), content: '![ảnh](../assets/a%20b.png)' }))
    expect(md(e)).toContain('![ảnh](../assets/a%20b.png)')
    expect(e.getHTML()).toContain('src="notidian-asset://f/assets/a%20b.png"')
  })
  it('keeps relative markdown links', () => {
    const out = md(make('[họp](Dự%20án/Họp.md)'))
    const href = /\]\(([^)]+)\)/.exec(out)![1]
    expect(resolveFromPage('T.md', href)).toBe('Dự án/Họp.md') // encoding may differ, meaning must not
  })
})

describe('images never corrupt the surrounding markdown', () => {
  const insertAt = (content: string, pos: number) => {
    const e = make(content)
    e.commands.setTextSelection(pos)
    e.chain().setImage({ src: 'assets/a.png', alt: 'a' }).run()
    return md(e)
  }
  it('inserted mid-paragraph: text and heading stay separate', () => {
    const out = insertAt('# A\n\nchữ dài\n\nđoạn hai', 9)
    expect(out).toContain('![a](assets/a.png)')
    expect(out).toContain('# A\n\n')
    expect(out.split('\n\n').some((b) => b.startsWith('# A') && b.includes('chữ'))).toBe(false)
    expect(out).toContain('đoạn hai')
  })
  it('inserted at the very start: not glued to the heading', () => {
    const out = insertAt('# A\n', 1)
    expect(out).not.toMatch(/\)# A/)
    expect(out).toContain('# A')
  })
  it('inserted at the end of the last paragraph', () => {
    const out = insertAt('# A\n\nchữ', 7)
    expect(out.startsWith('# A\n\nchữ')).toBe(true)
    expect(out).toContain('![a](assets/a.png)')
  })
  it('survives save and reload with the same blocks', () => {
    const out = insertAt('# A\n\nchữ dài\n\nđoạn hai', 9)
    const again = md(make(out))
    expect(again).toBe(out)
  })
  it('loaded images keep their text neighbours', () => {
    const out = md(make('# A\n\nchữ ![a](x.png) sau\n\nđoạn hai'))
    expect(out.split('\n\n').some((b) => b.startsWith('# A') && b.includes('chữ'))).toBe(false)
    expect(out).toContain('chữ')
    expect(out).toContain('sau')
    expect(out).toContain('![a](x.png)')
  })
  it('escapes brackets and parentheses in alt and src', () => {
    const e = make('x')
    e.chain().setImage({ src: 'a(1).png', alt: 'b[2]' }).run()
    expect(md(e)).toContain('![b\\[2\\]](a\\(1\\).png)')
  })
})
