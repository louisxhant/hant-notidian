import { Node, Mark, Extension, InputRule, mergeAttributes } from '@tiptap/core'
import type { Editor } from '@tiptap/core'
import { Plugin, PluginKey } from '@tiptap/pm/state'
import { Decoration, DecorationSet } from '@tiptap/pm/view'
import type { Node as PMNode } from '@tiptap/pm/model'
import Underline from '@tiptap/extension-underline'
import katex from 'katex'
import { tr } from './i18n'

declare module '@tiptap/core' {
  interface Commands<ReturnType> {
    details: { setDetails: () => ReturnType }
    textColor: { setTextColor: (color: string) => ReturnType; unsetTextColor: () => ReturnType }
    callout: { setCallout: (type: string) => ReturnType }
  }
}

/* ------------------------------------------------------------------ markdown syntax */

/**
 * How the extra blocks are written in the .md file (plain text, no raw HTML is ever parsed):
 *   toggle     <details>\n<summary>Tiêu đề</summary>\n\nnội dung\n\n</details>
 *   callout    > [!NOTE]\n>\n> nội dung            (GitHub alert syntax)
 *   math       $$\nlatex\n$$   and   $latex$
 *   underline  <u>chữ</u>
 */
export const CALLOUTS: Record<string, string> = { note: 'Ghi chú', tip: 'Mẹo', important: 'Quan trọng', warning: 'Cảnh báo', caution: 'Nguy hiểm' }

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type MD = any

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;')

function installSyntax(md: MD): void {
  if (md.__notidian) return // parse() calls setup on the same instance every time
  md.__notidian = true
  const lineOf = (state: MD, n: number): string => state.src.slice(state.bMarks[n] + state.tShift[n], state.eMarks[n])

  md.block.ruler.before('paragraph', 'details', (state: MD, start: number, end: number, silent: boolean) => {
    if (state.sCount[start] - state.blkIndent >= 4) return false
    let line = lineOf(state, start).trim()
    let last = start
    // a title with a line break (Shift+Enter) spans several lines, up to the closing tag
    if (line.startsWith('<summary>')) {
      while (!line.endsWith('</summary>') && last + 1 < end && lineOf(state, last + 1).trim() !== '') line += '\n' + lineOf(state, ++last).trim()
    }
    const sum = /^<summary>([\s\S]*)<\/summary>$/.exec(line)
    const type = line === '<details>' ? 'details_open' : line === '</details>' ? 'details_close' : sum ? 'summary' : null
    if (!type) return false
    if (silent) return true
    if (type === 'summary') {
      state.push('summary_open', 'summary', 1).block = true
      const inl = state.push('inline', '', 0)
      inl.content = sum![1]
      inl.children = []
      state.push('summary_close', 'summary', -1).block = true
    } else {
      state.push(type, 'details', type === 'details_open' ? 1 : -1).block = true
    }
    state.line = last + 1
    return true
  }, { alt: ['paragraph', 'reference', 'blockquote', 'list'] })
  md.renderer.rules.details_open = () => '<details>\n'
  md.renderer.rules.details_close = () => '</details>\n'
  md.renderer.rules.summary_open = () => '<summary>'
  md.renderer.rules.summary_close = () => '</summary>\n'

  md.block.ruler.before('fence', 'math_block', (state: MD, start: number, end: number, silent: boolean) => {
    if (state.sCount[start] - state.blkIndent >= 4) return false
    const first = lineOf(state, start)
    if (!first.startsWith('$$')) return false
    const rest = first.slice(2)
    let latex: string
    let next = start + 1
    if (rest.trim().length > 2 && rest.trimEnd().endsWith('$$')) {
      latex = rest.trim().slice(0, -2).trim()
    } else {
      const lines = [rest]
      let closed = false
      for (; next < end; next++) {
        const line = lineOf(state, next)
        if (line.trimEnd().endsWith('$$')) { lines.push(line.trimEnd().slice(0, -2)); closed = true; next++; break }
        lines.push(line)
      }
      if (!closed) return false
      latex = lines.join('\n').trim()
    }
    if (silent) return true
    const t = state.push('math_block', 'div', 0)
    t.block = true
    t.content = latex
    t.map = [start, next]
    state.line = next
    return true
  })
  md.renderer.rules.math_block = (tokens: MD[], i: number) => `<div data-math-block data-latex="${esc(tokens[i].content)}"></div>\n`

  md.inline.ruler.push('math_inline', (state: MD, silent: boolean) => {
    const src: string = state.src
    const start: number = state.pos
    if (src.charCodeAt(start) !== 0x24 || src.charCodeAt(start + 1) === 0x24) return false
    // $`x`$ (as on GitHub) is always a formula: used where plain $x$ would read as ordinary text
    if (src[start + 1] === '`') {
      const close = src.indexOf('`$', start + 2)
      if (close > start + 2) {
        if (!silent) state.push('math_inline', 'span', 0).content = src.slice(start + 2, close)
        state.pos = close + 2
        return true
      }
    }
    if (start > 0 && /[\p{L}\p{N}]/u.test(src[start - 1])) return false // a$b…c$d is not a formula
    const first = src[start + 1]
    if (!first || /\s/.test(first)) return false
    let end = start + 1
    for (;;) {
      end = src.indexOf('$', end)
      if (end === -1) return false
      if (src[end - 1] === '\\') end++
      else break
    }
    if (end === start + 1 || /\s/.test(src[end - 1]) || /\d/.test(src[end + 1] ?? '')) return false // "$5 và $10" is money
    if (!silent) state.push('math_inline', 'span', 0).content = src.slice(start + 1, end)
    state.pos = end + 1
    return true
  })
  md.renderer.rules.math_inline = (tokens: MD[], i: number) => `<span data-math-inline data-latex="${esc(tokens[i].content)}"></span>`

  md.inline.ruler.push('underline', (state: MD, silent: boolean) => {
    const m = /^<(\/?)u>/.exec(state.src.slice(state.pos, state.pos + 4))
    if (!m) return false
    if (!silent) state.push(m[1] ? 'u_close' : 'u_open', 'u', m[1] ? -1 : 1)
    state.pos += m[0].length
    return true
  })
  md.inline.ruler.push('text_color', (state: MD, silent: boolean) => {
    const rest: string = state.src.slice(state.pos, state.pos + 40)
    const open = /^<span data-color="(red|orange|green|blue|purple|gray)">/.exec(rest)
    if (open) {
      if (!silent) { const t = state.push('color_open', 'span', 1); t.attrSet('data-color', open[1]); state.env.__colors = (state.env.__colors ?? 0) + 1 }
      state.pos += open[0].length
      return true
    }
    if (rest.startsWith('</span>') && (state.env.__colors ?? 0) > 0) {
      if (!silent) { state.push('color_close', 'span', -1); state.env.__colors-- }
      state.pos += 7
      return true
    }
    return false
  })
  md.renderer.rules.color_open = (tokens: MD[], i: number) => `<span data-color="${tokens[i].attrGet('data-color')}">`
  md.renderer.rules.color_close = () => '</span>'
  md.renderer.rules.u_open = () => '<u>'
  md.renderer.rules.u_close = () => '</u>'

  // `> [!NOTE]` as the first line of a quote turns the quote into a callout
  md.core.ruler.after('block', 'callout', (state: MD) => {
    const t: MD[] = state.tokens
    for (let i = 0; i < t.length; i++) {
      if (t[i].type !== 'blockquote_open' || t[i + 1]?.type !== 'paragraph_open' || t[i + 2]?.type !== 'inline') continue
      const inl = t[i + 2]
      const m = /^\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\][ \t]*(?:\n|$)/i.exec(inl.content)
      if (!m) continue
      t[i].attrSet('data-callout', m[1].toLowerCase())
      inl.content = inl.content.slice(m[0].length)
      if (!inl.content.trim()) t.splice(i + 1, 3)
    }
  })
}

/** Carries the markdown-it rules above; the name is only used to look the spec up. */
export const Syntax = Extension.create({
  name: 'notidianSyntax',
  addStorage() {
    return { markdown: { serialize() { /* no node of its own */ }, parse: { setup: installSyntax } } }
  }
})

/* ------------------------------------------------------------------ underline */

export const UnderlineMd = Underline.extend({
  addStorage() {
    return { markdown: { serialize: { open: '<u>', close: '</u>', mixable: true, expelEnclosingWhitespace: true }, parse: {} } }
  }
})

/* ------------------------------------------------------------------ text colour */

export const TEXT_COLORS: Record<string, string> = { red: 'Đỏ', orange: 'Cam', green: 'Xanh lá', blue: 'Xanh dương', purple: 'Tím', gray: 'Xám' }

/** Text colour, written as <span data-color="red">…</span> (Markdown has no colour). */
export const TextColor = Mark.create({
  name: 'textColor',
  addAttributes() {
    return { color: { default: 'red' } }
  },
  parseHTML: () => [{ tag: 'span[data-color]', getAttrs: (el) => { const c = (el as HTMLElement).getAttribute('data-color') ?? ''; return c in TEXT_COLORS ? { color: c } : false } }],
  renderHTML: ({ HTMLAttributes }) => ['span', mergeAttributes(HTMLAttributes, { 'data-color': HTMLAttributes.color }), 0],
  addCommands() {
    return {
      setTextColor: (color: string) => ({ commands }) => commands.setMark('textColor', { color }),
      unsetTextColor: () => ({ commands }) => commands.unsetMark('textColor')
    }
  },
  addStorage() {
    return {
      markdown: {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        serialize: { open: (_s: any, mark: any) => `<span data-color="${mark.attrs.color}">`, close: '</span>', mixable: true, expelEnclosingWhitespace: true },
        parse: {}
      }
    }
  }
})

/** `"` + space turns the line into a quote (same as `>`). */
export const QuoteRule = Extension.create({
  name: 'quoteRule',
  addInputRules() {
    return [new InputRule({ find: /^"\s$/, handler: ({ range, chain }) => { chain().deleteRange(range).toggleBlockquote().run() } })]
  }
})

/** `>#` / `>##` / `>###` + space: a heading that can be folded (every heading has the fold button; this is the quick way to start one). */
export const FoldHeadingRule = Extension.create({
  name: 'foldHeadingRule',
  addInputRules() {
    return [
      new InputRule({
        find: /^>(#{1,3})\s$/,
        handler: ({ range, match, chain }) => { chain().deleteRange(range).setNode('heading', { level: match[1].length }).run() }
      })
    ]
  }
})

/* ------------------------------------------------------------------ toggle */

const detailsJson = { type: 'details', content: [{ type: 'summary' }, { type: 'paragraph' }] }

export const Summary = Node.create({
  name: 'summary',
  content: 'inline*',
  defining: true,
  parseHTML: () => [{ tag: 'summary' }, { tag: 'div[data-type=summary]' }],
  renderHTML: ({ HTMLAttributes }) => ['div', mergeAttributes(HTMLAttributes, { 'data-type': 'summary' }), 0],
  addStorage() {
    return { markdown: { serialize() { /* written by Details */ }, parse: {} } }
  }
})

export const Details = Node.create({
  name: 'details',
  group: 'block',
  content: 'summary block+',
  defining: true,
  parseHTML: () => [{ tag: 'details' }, { tag: 'div[data-type=details]' }],
  renderHTML: ({ HTMLAttributes }) => ['div', mergeAttributes(HTMLAttributes, { 'data-type': 'details' }), 0],
  addCommands() {
    return { setDetails: () => ({ commands }) => commands.insertContent(detailsJson) }
  },
  addInputRules() {
    return [
      new InputRule({
        find: /^>-\s$/,
        handler: ({ range, chain }) => { chain().deleteRange(range).insertContent(detailsJson).run() }
      })
    ]
  },
  addStorage() {
    return {
      markdown: {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        serialize(state: any, node: any) {
          state.write('<details>\n')
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          node.forEach((child: any, _off: number, i: number) => {
            if (i === 0) {
              state.write('<summary>')
              state.renderInline(child)
              state.write('</summary>')
              state.closeBlock(child)
            } else state.render(child, node, i)
          })
          state.write('</details>')
          state.closeBlock(node)
        },
        parse: {}
      }
    }
  }
})

/* ------------------------------------------------------------------ callout */

export const Callout = Node.create({
  name: 'callout',
  group: 'block',
  content: 'block+',
  defining: true,
  addAttributes() {
    return { type: { default: 'note' } }
  },
  parseHTML: () => [
    { tag: 'blockquote[data-callout]', priority: 200, getAttrs: (el) => ({ type: (el as HTMLElement).getAttribute('data-callout') }) },
    { tag: 'div[data-callout]', getAttrs: (el) => ({ type: (el as HTMLElement).getAttribute('data-callout') }) }
  ],
  renderHTML: ({ node, HTMLAttributes }) => ['div', mergeAttributes(HTMLAttributes, { 'data-callout': node.attrs.type, class: 'callout' }), 0],
  addCommands() {
    return {
      setCallout: (type: string) => ({ commands }) => commands.insertContent({ type: 'callout', attrs: { type }, content: [{ type: 'paragraph' }] })
    }
  },
  addStorage() {
    return {
      markdown: {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        serialize(state: any, node: any) {
          state.wrapBlock('> ', null, node, () => {
            state.write(`[!${String(node.attrs.type).toUpperCase()}]`)
            state.closeBlock(node)
            state.renderContent(node)
          })
        },
        parse: {}
      }
    }
  }
})

/* ------------------------------------------------------------------ math */

function renderMath(el: HTMLElement, latex: string, display: boolean): void {
  if (!latex.trim()) {
    el.textContent = display ? tr('Công thức (bấm để nhập LaTeX)') : '∑'
    el.classList.add('empty')
    return
  }
  el.classList.remove('empty')
  try {
    katex.render(latex, el, { displayMode: display, throwOnError: false, strict: 'ignore', trust: false })
  } catch {
    el.textContent = latex
  }
}

function mathNode(name: string, inline: boolean) {
  return Node.create({
    name,
    group: inline ? 'inline' : 'block',
    inline,
    atom: true,
    selectable: true,
    addAttributes() {
      return { latex: { default: '' } }
    },
    parseHTML: () => [{ tag: inline ? 'span[data-math-inline]' : 'div[data-math-block]', getAttrs: (el) => ({ latex: (el as HTMLElement).getAttribute('data-latex') ?? '' }) }],
    renderHTML: ({ node }) => [inline ? 'span' : 'div', { [inline ? 'data-math-inline' : 'data-math-block']: '', 'data-latex': node.attrs.latex }],
    addNodeView() {
      return ({ node, getPos, editor }) => {
        let current = node
        const dom = document.createElement(inline ? 'span' : 'div')
        dom.className = inline ? 'math math-inline' : 'math math-block'
        const shown = document.createElement(inline ? 'span' : 'div')
        dom.append(shown)
        let box: HTMLTextAreaElement | null = null
        const draw = () => renderMath(shown, current.attrs.latex as string, !inline)
        const commit = (value: string | null) => {
          const b = box
          box = null
          b?.remove()
          shown.hidden = false
          const pos = getPos()
          if (value !== null && value !== current.attrs.latex && typeof pos === 'number') {
            editor.view.dispatch(editor.state.tr.setNodeMarkup(pos, undefined, { latex: value.trim() }))
          } else draw()
        }
        const edit = () => {
          if (box || !editor.isEditable) return
          box = document.createElement('textarea')
          box.className = 'math-src'
          box.setAttribute('aria-label', tr('Công thức LaTeX'))
          box.rows = inline ? 1 : 3
          box.value = current.attrs.latex as string
          box.addEventListener('blur', () => commit(box?.value ?? null))
          box.addEventListener('keydown', (ev) => {
            if (ev.key === 'Escape') { ev.preventDefault(); commit(null); editor.commands.focus() }
            else if (ev.key === 'Enter' && (ev.ctrlKey || ev.metaKey || inline)) { ev.preventDefault(); commit(box?.value ?? null); editor.commands.focus() }
          })
          shown.hidden = true
          dom.append(box)
          box.focus()
        }
        dom.addEventListener('click', edit)
        draw()
        if (!current.attrs.latex) setTimeout(edit, 0)
        return {
          dom,
          update(n: PMNode) {
            if (n.type !== current.type) return false
            current = n
            if (!box) draw()
            return true
          },
          stopEvent: (ev: Event) => !!box && ev.target === box,
          ignoreMutation: () => true
        }
      }
    },
    addStorage() {
      return {
        markdown: {
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          serialize(state: any, node: any, parent: any, index: number) {
            const latex = String(node.attrs.latex ?? '')
            if (inline) {
              if (!latex.trim()) return // a bare $$ would open a display formula on reload
              const prev = parent.maybeChild(index - 1)
              const next = parent.maybeChild(index + 1)
              const glued = /[\p{L}\p{N}]$/u.test(prev?.text ?? '') || /^\d/.test(next?.text ?? '') || prev?.type === node.type
              state.write(glued ? `$\`${latex}\`$` : `$${latex}$`)
            } else {
              state.write(`$$\n${latex}\n$$`)
              state.closeBlock(node)
            }
          },
          parse: {}
        }
      }
    },
    addInputRules() {
      return inline
        ? []
        : [new InputRule({ find: /^\$\$\s$/, handler: ({ range, chain }) => { chain().deleteRange(range).insertContent({ type: name, attrs: { latex: '' } }).run() } })]
    }
  })
}

export const MathBlock = mathNode('mathBlock', false)
export const MathInline = mathNode('mathInline', true)

/* ------------------------------------------------------------------ folding (this machine only) */

export const foldKey = new PluginKey<Set<string>>('fold')
const storeKey = (page: string) => `notidian.fold.${page}`

function loadClosed(page: string): Set<string> {
  try {
    return new Set(JSON.parse(globalThis.localStorage?.getItem(storeKey(page)) ?? '[]') as string[])
  } catch {
    return new Set()
  }
}

/**
 * Collapsed toggles, headings and list items. Which ones are closed is kept per machine in
 * localStorage (keyed by page and by the block's text), never in the document or the .md file.
 */
export function foldPlugin(page: string): Plugin {
  return new Plugin<Set<string>>({
    key: foldKey,
    state: {
      init: () => loadClosed(page),
      apply(tr, closed) {
        const k = tr.getMeta(foldKey) as string | undefined
        if (!k) return closed
        const next = new Set(closed)
        if (!next.delete(k)) next.add(k)
        try { globalThis.localStorage?.setItem(storeKey(page), JSON.stringify([...next])) } catch { /* private mode: keep in memory */ }
        return next
      }
    },
    props: {
      decorations(state) {
        const closed = foldKey.getState(state)!
        const seen = new Map<string, number>()
        const keyOf = (kind: string, text: string) => {
          const base = `${kind}|${text.slice(0, 80)}`
          const n = seen.get(base) ?? 0
          seen.set(base, n + 1)
          return `${base}|${n}`
        }
        const out: Decoration[] = []
        const button = (pos: number, key: string, label: string) => {
          const shut = closed.has(key)
          out.push(Decoration.widget(pos, (view) => {
            const b = document.createElement('button')
            b.type = 'button'
            b.contentEditable = 'false'
            b.className = 'fold' + (shut ? ' closed' : '')
            b.setAttribute('aria-label', shut ? tr('Mở rộng {what}', { what: tr(label) }) : tr('Thu gọn {what}', { what: tr(label) }))
            b.setAttribute('aria-expanded', String(!shut))
            b.textContent = '▸'
            b.addEventListener('mousedown', (ev) => ev.preventDefault()) // keep the caret where it is
            b.addEventListener('click', () => view.dispatch(view.state.tr.setMeta(foldKey, key)))
            return b
          }, { side: -1, key: `${key}#${shut}` }))
          return shut
        }
        let hideLevel: number | null = null
        state.doc.descendants((node, pos, parent) => {
          const top = parent === state.doc
          if (top && node.type.name === 'heading') {
            const level = node.attrs.level as number
            const key = keyOf(`h${level}`, node.textContent)
            if (hideLevel !== null && level <= hideLevel) hideLevel = null
            if (hideLevel !== null) out.push(Decoration.node(pos, pos + node.nodeSize, { class: 'folded' }))
            else if (button(pos + 1, key, 'mục này')) hideLevel = level
          } else if (top && hideLevel !== null) {
            out.push(Decoration.node(pos, pos + node.nodeSize, { class: 'folded' }))
          }
          if (node.type.name === 'details') {
            const key = keyOf('d', node.firstChild?.textContent ?? '')
            if (button(pos + 2, key, 'toggle')) out.push(Decoration.node(pos, pos + node.nodeSize, { class: 'is-closed' }))
          } else if (node.type.name === 'listItem' || node.type.name === 'taskItem') {
            const nested = node.lastChild
            if (node.childCount > 1 && nested && /List$/.test(nested.type.name)) {
              const key = keyOf('li', node.firstChild?.textContent ?? '')
              if (button(pos + 1, key, 'danh sách con')) {
                const at = pos + 1 + node.content.size - nested.nodeSize
                out.push(Decoration.node(at, at + nested.nodeSize, { class: 'folded', 'data-hidden': String(nested.childCount) }))
              }
            }
          }
        })
        return DecorationSet.create(state.doc, out)
      }
    }
  })
}

export const Fold = (page: string) => Extension.create({ name: 'fold', addProseMirrorPlugins: () => [foldPlugin(page)] })

/** Is the toggle/heading/list item identified by `key` collapsed in this editor? (used by tests) */
export const isClosed = (e: Editor, key: string) => !!foldKey.getState(e.state)?.has(key)
