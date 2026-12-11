// @vitest-environment jsdom
import { describe, it, expect, afterEach } from 'vitest'
import { Editor as TipTap } from '@tiptap/core'
import { DOMParser as PMDOMParser } from '@tiptap/pm/model'
import { makeExtensions, outlineOf, toMarkdown, filterCommands, GROUPS, setBlockType, blockTypeOf, addBelow, insertPlain, fileLink } from './Editor'
import { foldKey, isClosed } from './blocks'
import { alignColumn } from './table'
import { findAnchors, commentsKey } from './commentMarks'
import { DEFAULT_KEYMAP, assignKey, type Keymap } from '../../main/keymap'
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

describe('image width', () => {
  const imgs = (e: TipTap) => { const out: any[] = []; e.state.doc.descendants((n) => { if (n.type.name === 'image') out.push(n.attrs) }); return out }
  it('reads ![alt|300](src) as a 300px wide image and writes it back the same', () => {
    const e = make('![ảnh|300](assets/a.png)')
    expect(imgs(e)[0]).toMatchObject({ alt: 'ảnh', width: 300, src: 'assets/a.png' })
    expect(md(e)).toContain('![ảnh|300](assets/a.png)')
    expect(md(make(md(e)))).toBe(md(e))
  })
  it('reads |300x200 as 300px wide', () => {
    expect(imgs(make('![a|300x200](x.png)'))[0]).toMatchObject({ alt: 'a', width: 300 })
  })
  it('leaves images without a width as they were', () => {
    const e = make('![a](x.png)')
    expect(imgs(e)[0].width).toBeNull()
    expect(md(e)).toContain('![a](x.png)')
  })
  it('a changed width is saved, and removing it goes back to the plain form', () => {
    const e = make('![a](x.png)')
    const at = () => { let p = -1; e.state.doc.descendants((n, pos) => { if (n.type.name === 'image') p = pos }); return p }
    e.view.dispatch(e.state.tr.setNodeMarkup(at(), undefined, { ...imgs(e)[0], width: 240 }))
    expect(md(e)).toContain('![a|240](x.png)')
    expect(e.getHTML()).toContain('width="240"')
    e.view.dispatch(e.state.tr.setNodeMarkup(at(), undefined, { ...imgs(e)[0], width: null }))
    expect(md(e)).toContain('![a](x.png)')
  })
  it('a sized image in a table cell keeps the table intact', () => {
    const e = make('| a | b |\n| --- | --- |\n| ![ảnh\\|120](anh.png) | c |')
    expect(imgs(e)[0]).toMatchObject({ alt: 'ảnh', width: 120 })
    const saved = md(e)
    expect(saved).toContain('![ảnh\\|120](anh.png)')
    const again = make(saved)
    expect(imgs(again)[0]).toMatchObject({ alt: 'ảnh', width: 120 })
    expect(again.getText()).toContain('c')
  })
  it('a pasted percentage width is not taken as pixels', () => {
    const e = make('x')
    const div = document.createElement('div')
    div.innerHTML = '<img src="x.png" width="50%" height="20"><img src="y.png" width="200" data-width="200"><img src="z.png" width="800"><img src="w.png" alt="c|120" data-width="100%">'
    const doc = PMDOMParser.fromSchema(e.schema).parse(div)
    const got: any[] = []
    doc.descendants((n) => { if (n.type.name === 'image') got.push(n.attrs) })
    expect(got[0]).toMatchObject({ width: null, height: null })
    expect(got[1]).toMatchObject({ width: 200 })
    expect(got[2]).toMatchObject({ width: null }) // another page's width is not written into the file
    expect(got[3]).toMatchObject({ alt: 'c', width: 120 }) // another page's own data-width is not ours
  })
  it('alt text that only looks like a width stays text', () => {
    expect(imgs(make('![Doanh thu | 2024](c.png)'))[0]).toMatchObject({ alt: 'Doanh thu | 2024', width: null })
    const e = make('x')
    e.chain().setImage({ src: 'x.png', alt: 'a|5' }).run()
    const saved = md(e)
    expect(saved).toContain('![a |5](x.png)')
    expect(imgs(make(saved))[0]).toMatchObject({ alt: 'a |5', width: null })
    const w = make('![a|5|300](x.png)')
    expect(imgs(w)[0]).toMatchObject({ alt: 'a|5', width: 300 })
    expect(md(w)).toContain('![a|5|300](x.png)')
  })
  it('alt text ending in a space keeps its width', () => {
    const e = make('![foo ](x.png)')
    let at = -1
    e.state.doc.descendants((n, pos) => { if (n.type.name === 'image') at = pos })
    e.view.dispatch(e.state.tr.setNodeMarkup(at, undefined, { ...imgs(e)[0], width: 300 }))
    expect(imgs(make(md(e)))[0]).toMatchObject({ width: 300 })
  })
  it('copy and paste inside the editor keeps alt text and width as they were', () => {
    const e = make('![a|5|300](x.png)')
    const e2 = make('x')
    e2.chain().setImage({ src: 'y.png', alt: 'b|7' }).run()
    for (const html of [e.getHTML(), e2.getHTML()]) {
      const div = document.createElement('div')
      div.innerHTML = html
      const got: any[] = []
      PMDOMParser.fromSchema(e.schema).parse(div).descendants((n) => { if (n.type.name === 'image') got.push(n.attrs) })
      expect(got[0]).toMatchObject(html === e.getHTML() ? { alt: 'a|5', width: 300 } : { alt: 'b|7', width: null })
    }
  })
})

describe('toggle, callout, formulas and underline', () => {
  const roundTrip = (s: string) => md(make(s))
  it('toggle survives a round trip as <details>', () => {
    const src = '<details>\n<summary>Chi tiết</summary>\n\nnội dung **đậm**\n\n- một\n- hai\n\n</details>'
    const e = make(src)
    expect(e.state.doc.firstChild!.type.name).toBe('details')
    expect(md(e)).toBe(src)
    expect(roundTrip(md(e))).toBe(src)
  })
  it('callout is written as a GitHub alert and read back', () => {
    const e = make('> [!WARNING]\n> cẩn thận\n\nsau')
    expect(e.state.doc.firstChild!.type.name).toBe('callout')
    expect(e.state.doc.firstChild!.attrs.type).toBe('warning')
    const out = md(e)
    expect(out).toContain('> [!WARNING]')
    expect(out).toContain('> cẩn thận')
    expect(roundTrip(out)).toBe(out)
  })
  it('a plain quote stays a quote', () => {
    const e = make('> chỉ là trích dẫn')
    expect(e.state.doc.firstChild!.type.name).toBe('blockquote')
    expect(md(e)).toBe('> chỉ là trích dẫn')
  })
  it('block and inline formulas round trip', () => {
    const src = 'công thức $E=mc^2$ trong dòng\n\n$$\n\\int_0^1 x\\,dx\n$$'
    const e = make(src)
    const types: string[] = []
    e.state.doc.descendants((n) => { types.push(n.type.name) })
    expect(types).toContain('mathInline')
    expect(types).toContain('mathBlock')
    expect(md(e)).toBe(src)
  })
  it('money is not a formula', () => {
    const e = make('giá $5 và $10 thôi')
    let math = 0
    e.state.doc.descendants((n) => { if (n.type.name.startsWith('math')) math++ })
    expect(math).toBe(0)
    expect(md(e)).toContain('$5 và $10')
  })
  it('underline is written as <u> and read back', () => {
    const e = make('chữ <u>gạch chân</u> đây')
    expect(e.getHTML()).toContain('<u>gạch chân</u>')
    expect(md(e)).toBe('chữ <u>gạch chân</u> đây')
  })
  it('other raw html is never parsed, it stays text', () => {
    const e = make('x <img src=x onerror=alert(1)> y')
    expect(e.getHTML()).not.toContain('<img')
    expect(md(e)).toContain('&lt;img src=x onerror=alert(1)&gt;') // kept as visible, escaped text
    expect(md(make(md(e)))).toBe(md(e)) // and stable on the next save
  })
  it('toggle and folding state: closing a toggle never changes the markdown', () => {
    const src = '<details>\n<summary>Mở</summary>\n\nbên trong\n\n</details>'
    const e = make(src)
    e.view.dispatch(e.state.tr.setMeta(foldKey, 'd|Mở|0'))
    expect(isClosed(e, 'd|Mở|0')).toBe(true)
    expect(md(e).trimEnd()).toBe(src) // (the editor adds an empty paragraph after a last block, hence trimEnd)
    expect(e.view.dom.querySelector('.is-closed')).not.toBeNull()
  })
  it('a closed heading hides the blocks up to the next heading of the same or higher level', () => {
    const e = make('# A\n\na1\n\n## B\n\nb1\n\n# C\n\nc1')
    e.view.dispatch(e.state.tr.setMeta(foldKey, 'h1|A|0'))
    const hidden = [...e.view.dom.querySelectorAll('.folded')].map((n) => n.textContent)
    expect(hidden).toEqual(['a1', 'B', 'b1'])
  })
  it('a closed list item hides only its nested list', () => {
    const e = make('- cha\n  - con 1\n  - con 2\n- khác')
    e.view.dispatch(e.state.tr.setMeta(foldKey, 'li|cha|0'))
    const hidden = e.view.dom.querySelectorAll('.folded')
    expect(hidden.length).toBe(1)
    expect(hidden[0].textContent).toContain('con 1')
    expect(md(e)).toContain('con 2')
  })
})

describe('comment anchors', () => {
  const th = (id: string, anchor: string, resolved = false) => ({ id, anchor, resolved, messages: [] })
  it('finds the quoted text inside one block and ignores resolved or missing ones', () => {
    const e = make('# Tiêu đề\n\nluồng dữ liệu chính\n\nđoạn khác')
    const a = findAnchors(e.state.doc, [th('1', 'dữ liệu'), th('2', 'không có'), th('3', 'khác', true), th('4', '')])
    expect(a.map((x) => x.id)).toEqual(['1'])
    expect(e.state.doc.textBetween(a[0].from, a[0].to)).toBe('dữ liệu')
  })
  it('shows an anchored thread as a highlight in the page', () => {
    const e = make('luồng dữ liệu chính')
    e.view.dispatch(e.state.tr.setMeta(commentsKey, [th('t1', 'dữ liệu')]))
    const m = e.view.dom.querySelector('.comment')
    expect(m?.textContent).toBe('dữ liệu')
    expect(m?.getAttribute('data-thread')).toBe('t1')
    expect(md(e)).toBe('luồng dữ liệu chính') // highlights never reach the .md
  })
  it('anchors inside formatted text still match', () => {
    const e = make('một **đậm** hai')
    const a = findAnchors(e.state.doc, [th('1', 'đậm')])
    expect(e.state.doc.textBetween(a[0].from, a[0].to)).toBe('đậm')
  })
})

describe('user keymap', () => {
  const key = (e: TipTap, k: string, mods: Partial<KeyboardEventInit> = { ctrlKey: true }) => {
    const ev = new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true, ...mods })
    return e.view.someProp('handleKeyDown', (f) => f(e.view, ev))
  }
  const withMap = (map: Keymap, content = 'chữ') => {
    const e = track(new TipTap({ extensions: makeExtensions('', undefined, () => map), content }))
    e.commands.selectAll()
    return e
  }
  it('default keys format the selection', () => {
    const e = withMap(DEFAULT_KEYMAP)
    expect(key(e, 'b')).toBe(true)
    expect(md(e)).toBe('**chữ**')
    expect(key(e, 'u')).toBe(true)
    expect(md(e)).toContain('<u>')
  })
  it('a rebound key works and the old key stops working', () => {
    const map = { ...DEFAULT_KEYMAP, bold: 'Mod-Alt-b' }
    const e = withMap(map)
    key(e, 'b') // the old Ctrl B
    expect(md(e)).toBe('chữ')
    key(e, 'b', { ctrlKey: true, altKey: true })
    expect(md(e)).toBe('**chữ**')
  })
  it('swapped keys trade jobs', () => {
    const map = assignKey(DEFAULT_KEYMAP, 'bold', 'Mod-i', true)
    const e = withMap(map)
    key(e, 'i')
    expect(md(e)).toBe('**chữ**')
    key(e, 'b')
    expect(md(e)).toBe('***chữ***')
  })
})

describe('text colour, slash groups and block handles', () => {
  it('colour round trips as a span and unknown colours are dropped to plain text', () => {
    const e = make('một <span data-color="red">đỏ</span> hai')
    expect(e.getHTML()).toContain('data-color="red"')
    expect(md(e)).toBe('một <span data-color="red">đỏ</span> hai')
    expect(md(make('x <span data-color="pink">hồng</span> y'))).not.toContain('data-color="pink">hồng</span> y</p>')
    expect(md(make('lạc </span> chỗ'))).toContain('lạc')
  })
  it('colours the selection and takes it off again', () => {
    const e = make('chữ')
    e.commands.selectAll()
    e.chain().setTextColor('blue').run()
    expect(md(e)).toBe('<span data-color="blue">chữ</span>')
    e.chain().unsetTextColor().run()
    expect(md(e)).toBe('chữ')
  })
  it('slash commands come grouped in menu order', () => {
    const all = filterCommands('')
    const groups = all.map((c) => c.group)
    expect(groups).toEqual([...groups].sort((a, b) => GROUPS.indexOf(a) - GROUPS.indexOf(b)))
    expect(new Set(groups)).toEqual(new Set(GROUPS))
    expect(filterCommands('bang').map((c) => c.label)).toEqual(['Bảng', 'Bảng (database)'])
    expect(filterCommands('cong thuc').length).toBe(2)
  })
  it('a quote can be typed with " and a toggle with >-', () => {
    const typeThenSpace = (text: string) => {
      const e = make('')
      e.commands.insertContent({ type: 'text', text })
      const at = e.state.selection.from
      e.view.someProp('handleTextInput', (f) => f(e.view, at, at, ' ', () => e.state.tr))
      return e.state.doc.firstChild!.type.name
    }
    expect(typeThenSpace('"')).toBe('blockquote')
    expect(typeThenSpace('>-')).toBe('details')
    expect(typeThenSpace('$$')).toBe('mathBlock')
  })
  it('changes the block type and adds a block below with a slash', () => {
    const e = make('chữ')
    setBlockType(e, 'h2')
    expect(md(e).trimEnd()).toBe('## chữ')
    expect(blockTypeOf(e)).toBe('h2')
    setBlockType(e, 'bullet')
    expect(md(e)).toContain('- chữ')
    setBlockType(e, 'paragraph')
    expect(md(e).trimEnd()).toBe('chữ')
    const before = e.state.doc.childCount
    addBelow(e, 0)
    expect(e.state.doc.childCount).toBe(before + 1)
    expect(e.state.doc.child(1).textContent).toBe('/')
  })
})

describe('inline formula next to text', () => {
  it('survives a reload when glued to letters, digits or another formula', () => {
    const math = (latex: string) => ({ type: 'mathInline', attrs: { latex } })
    const text = (t: string) => ({ type: 'text', text: t })
    const e = make('')
    e.commands.setContent({ type: 'doc', content: [{ type: 'paragraph', content: [text('a'), math('x'), text('2 '), math('y'), math('z')] }] })
    const again = make(md(e))
    expect(again.getJSON()).toEqual(e.getJSON())
  })
})

describe('toggle title with a line break', () => {
  it('survives a reload', () => {
    const text = (t: string) => ({ type: 'text', text: t })
    const e = make('')
    e.commands.setContent({ type: 'doc', content: [{ type: 'details', content: [
      { type: 'summary', content: [text('dòng một'), { type: 'hardBreak' }, text('dòng hai')] },
      { type: 'paragraph', content: [text('bên trong')] }
    ] }] })
    const again = make(md(e))
    expect(again.getJSON().content![0]).toEqual(e.getJSON().content![0])
  })
})

describe('empty inline formula', () => {
  it('does not swallow the text before a later display formula', () => {
    const e = make('')
    e.commands.setContent({ type: 'doc', content: [
      { type: 'paragraph', content: [{ type: 'mathInline', attrs: { latex: '' } }] },
      { type: 'paragraph', content: [{ type: 'text', text: 'ở giữa' }] },
      { type: 'mathBlock', attrs: { latex: 'x' } }
    ] })
    const again = make(md(e))
    expect(again.getText()).toContain('ở giữa')
    expect(md(again)).toContain('$$\nx\n$$')
    expect(md(again).match(/\$\$/g)).toHaveLength(2)
  })
})

describe('markdown tables (GFM)', () => {
  // the two tables of the page from issue #65
  const ISSUE = [
    '# API-BV001-02 - Lấy danh sách các publication của dataset và project',
    '',
    '## Thông tin chung',
    '',
    '| **Mục** | **Nội dung** |',
    '| --- | --- |',
    '| **Method** | `GET` |',
    '| **URL** | `/api/v1/projects/{projectId}/publications` |',
    '| **Mô tả** | Lấy danh sách publication của dataset<br/>và project |',
    '| **Tham số** | `projectId`: id của project<br/>`datasetId`: id của dataset (tuỳ chọn) |',
    '',
    '## Lịch sử cập nhật',
    '',
    '| **Phiên bản** | **Ngày**   | **Người cập nhật** | **Nội dung** |',
    '|:-------------:|:----------:|--------------------|--------------|',
    '| 1.0           | 2024-01-10 | HaNT               | Tạo mới      |',
    '| 1.1           | 2024-02-01 | HaNT               | Đổi method từ `POST` sang `GET`<br/>Thêm tham số `datasetId` |'
  ].join('\n')
  const tables = (e: TipTap) => { const t: any[] = []; e.state.doc.forEach((n) => { if (n.type.name === 'table') t.push(n) }); return t }
  /** Cursor at the end of the text of the first cell whose text is `text`. */
  const into = (e: TipTap, text: string) => {
    let at = -1
    e.state.doc.descendants((n, pos) => { if (at < 0 && (n.type.name === 'tableCell' || n.type.name === 'tableHeader') && n.textContent === text) at = pos + n.nodeSize - 2 })
    expect(at).toBeGreaterThan(0)
    e.commands.setTextSelection(at)
  }
  const type = (e: TipTap, text: string) => e.commands.insertContent({ type: 'text', text })
  const out = (e: TipTap) => md(e).trimEnd() // (the editor adds an empty paragraph after a last block)
  /** The document without remembered table sources or trailing empty paragraphs: what the user sees. */
  const shape = (e: TipTap) => JSON.parse(JSON.stringify(e.getJSON(), (k, v) => (k === 'source' ? undefined : v)).replace(/(,\{"type":"paragraph"(,"attrs":\{[^}]*\})?\})+\]\}$/, ']}'))

  it('the issue page: two real tables, bold headers, inline code, and an unchanged save', () => {
    const e = make(ISSUE)
    const [info, history] = tables(e)
    expect(tables(e)).toHaveLength(2)
    expect(info.childCount).toBe(5)
    expect(history.childCount).toBe(3)
    expect(info.firstChild.firstChild.type.name).toBe('tableHeader')
    expect(info.child(1).firstChild.type.name).toBe('tableCell')
    const html = e.getHTML()
    expect(html).toContain('<th style="text-align: center;"><p><strong>Phiên bản</strong></p></th>')
    expect(html).toContain('<code>GET</code>')
    expect(html).toContain('<code>POST</code>')
    expect(html).toContain('dataset<br>và project')
    expect(html).not.toContain('&lt;br')
    expect(md(e).trimEnd()).toBe(ISSUE)
    expect(md(make(md(e))).trimEnd()).toBe(ISSUE)
  })
  it('an edited table is written in one clean form that reads back the same', () => {
    const e = make(ISSUE)
    into(e, 'Tạo mới')
    type(e, ' file')
    const saved = md(e)
    expect(saved).toContain('| **Phiên bản** | **Ngày** | **Người cập nhật** | **Nội dung** |\n| :---: | :---: | --- | --- |')
    expect(saved).toContain('| 1.0 | 2024-01-10 | HaNT | Tạo mới file |')
    expect(saved).toContain('| 1.1 | 2024-02-01 | HaNT | Đổi method từ `POST` sang `GET`<br/>Thêm tham số `datasetId` |')
    expect(saved).toContain('| **Method** | `GET` |') // the other table was not touched: kept as written
    expect(saved).not.toMatch(/\\[<>_{}-]/) // no extra escaping
    const again = make(saved)
    expect(shape(again)).toEqual(shape(e))
    expect(out(again)).toBe(out(e))
  })
  it('<br/> in a cell is a line break, and written back as <br/>', () => {
    const e = make('| a |\n| --- |\n| x<br>y<br />z **b<br/>c** |')
    const cell = tables(e)[0].child(1).firstChild
    expect(cell.firstChild.childCount).toBe(8)
    expect(e.getHTML()).toContain('x<br>y<br>z <strong>b<br>c</strong>')
    into(e, 'a')
    type(e, '!')
    expect(md(e)).toContain('| x<br/>y<br/>z **b<br/>c** |')
    // outside a table <br/> is still plain text
    expect(make('một<br/>hai').getHTML()).not.toContain('<br>')
  })
  it('escaped \\<br/> and &lt;br/&gt; in a cell stay literal text', () => {
    const e = make('| a |\n| --- |\n| x\\<br/>y &lt;br/&gt; z |')
    const cell = tables(e)[0].child(1).firstChild
    expect(cell.textContent).toBe('x<br/>y <br/> z')
    expect(e.getHTML()).not.toContain('<br>')
    into(e, 'a')
    type(e, '!')
    const saved = md(e)
    expect(saved).not.toMatch(/\| x<br\/>y/)
    expect(tables(make(saved))[0].child(1).firstChild.textContent).toBe('x<br/>y <br/> z')
  })
  it('a backslash before a pipe in inline code survives an edit', () => {
    const e = make('| a |\n| --- |\n| `x\\\\|y` and `p\\|q` and r \\| s |')
    const cell = () => tables(e)[0].child(1).firstChild
    expect(cell().textContent).toBe('x\\|y and p|q and r | s')
    into(e, 'a')
    type(e, '!')
    const again = make(md(e))
    expect(tables(again)[0].child(1).firstChild.textContent).toBe('x\\|y and p|q and r | s')
  })
  it('a code block cannot be put in a cell, so nothing is lost on save', () => {
    const e = make('| a |\n| --- |\n| b |')
    into(e, 'b')
    expect(e.commands.setCodeBlock()).toBe(false)
    expect(e.commands.toggleHeading({ level: 2 })).toBe(false)
    expect(tables(e)[0].child(1).firstChild.firstChild.type.name).toBe('paragraph')
  })
  it('an image in a cell is written back, not dropped', () => {
    const e = make('| a |\n| --- |\n| b |')
    into(e, 'b')
    e.chain().setImage({ src: 'anh.png', alt: 'ảnh' }).run()
    into(e, 'a')
    type(e, '!')
    const saved = md(e)
    expect(saved).toContain('![ảnh](anh.png)')
    expect(make(saved).getHTML()).toContain('anh.png')
  })
  it('Enter in a cell adds a line break, Tab goes to the next cell', () => {
    const e = make('| a | b |\n| --- | --- |\n| c | d |')
    into(e, 'c')
    const press = (key: string) => e.view.someProp('handleKeyDown', (f) => f(e.view, new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true })))
    expect(press('Enter')).toBe(true)
    type(e, 'mới')
    expect(md(e)).toContain('| c<br/>mới | d |')
    expect(press('Tab')).toBe(true)
    type(e, '+')
    expect(md(e)).toContain('| c<br/>mới | + |') // Tab selects the next cell's text, as in other editors
  })
  it('inline code, links and pipes in cells', () => {
    const src = '| code | link |\n| --- | --- |\n| `a \\| b` | [trang](x.md) và c \\| d |'
    const e = make(src)
    expect(out(e)).toBe(src)
    expect(e.getHTML()).toContain('<code>a | b</code>')
    expect(e.getHTML()).toContain('<a ')
    into(e, 'code')
    type(e, 's')
    expect(out(e)).toBe('| codes | link |\n| --- | --- |\n| `a \\| b` | [trang](x.md) và c \\| d |')
    expect(shape(make(md(e)))).toEqual(shape(e))
  })
  it('column alignment is read, kept, and can be set for a whole column', () => {
    const src = '| L | C | R | N |\n|:--|:-:|--:|---|\n| 1 | 2 | 3 | 4 |'
    const e = make(src)
    const aligns = (row: any) => { const a: unknown[] = []; row.forEach((c: any) => a.push(c.attrs.align)); return a }
    expect(aligns(tables(e)[0].child(0))).toEqual(['left', 'center', 'right', null])
    expect(aligns(tables(e)[0].child(1))).toEqual(['left', 'center', 'right', null])
    expect(out(e)).toBe(src)
    into(e, '4')
    alignColumn(e as never, 'right')
    expect(aligns(tables(e)[0].child(0))[3]).toBe('right')
    expect(out(e)).toBe('| L | C | R | N |\n| :--- | :---: | ---: | ---: |\n| 1 | 2 | 3 | 4 |')
  })
  it('empty cells stay empty', () => {
    const src = '| a |  | c |\n| --- | --- | --- |\n|  | x |  |'
    const e = make(src)
    expect(tables(e)[0].child(1).firstChild.textContent).toBe('')
    expect(out(e)).toBe(src)
    into(e, 'x')
    type(e, 'y')
    expect(out(e)).toBe('| a |  | c |\n| --- | --- | --- |\n|  | xy |  |')
    expect(shape(make(md(e)))).toEqual(shape(e))
  })
  it('undoing an edit gives back the table exactly as written', () => {
    const src = '|a|b|\n|-|-|\n|1|2|'
    const e = make(src)
    expect(out(e)).toBe(src)
    into(e, '1')
    type(e, '0')
    expect(out(e)).toBe('| a | b |\n| --- | --- |\n| 10 | 2 |')
    e.commands.undo()
    expect(out(e)).toBe(src)
  })
  it('rows and columns can be added and removed; a new table has a header row', () => {
    const e = make('chữ')
    e.commands.setTextSelection(4)
    e.chain().insertTable({ rows: 2, cols: 2, withHeaderRow: true }).run()
    expect(md(e)).toContain('|  |  |\n| --- | --- |\n|  |  |')
    e.chain().addColumnAfter().addRowAfter().run()
    expect(md(e)).toContain('|  |  |  |\n| --- | --- | --- |\n|  |  |  |\n|  |  |  |')
    e.chain().deleteRow().deleteColumn().run()
    expect(md(e)).toContain('|  |  |\n| --- | --- |\n|  |  |')
    expect(md(e)).toContain('chữ')
  })
  it('a table inside a list or quote round trips too', () => {
    const e = make('- mục\n\n  | a | b |\n  | --- | --- |\n  | 1 | 2 |\n\n> | q |\n> | --- |\n> | 1 |')
    expect(md(make(md(e)))).toBe(md(e))
    let n = 0
    e.state.doc.descendants((x) => { if (x.type.name === 'table') n++ })
    expect(n).toBe(2)
  })
})

describe('paste as plain text and links from the sidebar', () => {
  it('inserts text exactly as written, without the bold or italic at the cursor', () => {
    const e = make('*nghiêng*\n')
    e.commands.focus('end')
    insertPlain(e as never, 'Chữ **không đậm**')
    expect(md(e).trim()).toBe('*nghiêng*Chữ \\*\\*không đậm\\*\\*')
    insertPlain(e as never, 'một\nhai')
    expect(md(e).trim().split('\n').filter(Boolean)).toEqual(['*nghiêng*Chữ \\*\\*không đậm\\*\\*một', 'hai'])
  })
  it('links a dropped file by its path relative to the page', () => {
    expect(fileLink('Ghi chú.md', 'Tài liệu/Báo cáo.pdf', 'wiki')).toEqual({ type: 'text', text: 'Báo cáo.pdf', marks: [{ type: 'link', attrs: { href: 'T%C3%A0i%20li%E1%BB%87u/B%C3%A1o%20c%C3%A1o.pdf' } }] })
    expect(fileLink('A/x.md', 'B/Trang.md', 'wiki')).toEqual({ type: 'text', text: '[[Trang]]' })
    expect(fileLink('A/x.md', 'B/Trang.md', 'markdown').marks?.[0].attrs.href).toBe('../B/Trang.md')
  })
})
