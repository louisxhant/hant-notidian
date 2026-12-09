import { Extension, createDocument } from '@tiptap/core'
import type { Editor } from '@tiptap/core'
import type { Node as PMNode, Schema } from '@tiptap/pm/model'
import { TableMap } from '@tiptap/pm/tables'
import { Table, TableRow, TableHeader, TableCell } from '@tiptap/extension-table'
import HardBreak from '@tiptap/extension-hard-break'

/*
 * GFM tables (| a | b |). Read by markdown-it; written back by the serializer below:
 *   - a table that was not changed since it was read is written exactly as it was in the file
 *     (spacing, dashes, escapes), so opening and saving never rewrites it;
 *   - a changed table is written in one canonical form, alignment kept from the header row;
 *   - a line break in a cell is <br/> (the only way to break a line inside a GFM cell); it is read back
 *     as a line break, while other raw html stays text as everywhere else.
 */

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type MD = any

const BR = /<br\s*\/?>/i

function installTableSyntax(md: MD): void {
  if (md.__notidianTable) return // parse() calls setup on the same instance every time
  md.__notidianTable = true
  // remember the source of each top-level table, to write it back unchanged
  md.core.ruler.after('block', 'table_source', (state: MD) => {
    let lines: string[] | null = null
    for (const t of state.tokens as MD[]) {
      if (t.type !== 'table_open' || t.level !== 0 || !t.map) continue
      lines ??= (state.src as string).split('\n')
      t.attrSet('data-md', lines.slice(t.map[0], t.map[1]).join('\n').replace(/\s+$/, ''))
    }
  })
  // <br>, <br/>, <br /> inside a cell → line break. Runs before text_join, so \<br/> and &lt;br/&gt;
  // (still separate text_special tokens then) stay literal text
  md.core.ruler.before('text_join', 'table_br', (state: MD) => {
    let inCell = false
    for (const t of state.tokens as MD[]) {
      if (t.type === 'th_open' || t.type === 'td_open') inCell = true
      else if (t.type === 'th_close' || t.type === 'td_close') inCell = false
      else if (inCell && t.type === 'inline' && t.children) {
        const out: MD[] = []
        for (const c of t.children as MD[]) {
          if (c.type !== 'text' || !BR.test(c.content)) { out.push(c); continue }
          c.content.split(/<br\s*\/?>/i).forEach((part: string, i: number) => {
            if (i) { const b = new state.Token('hardbreak', 'br', 0); b.level = c.level; out.push(b) }
            if (part) { const x = new state.Token('text', '', 0); x.content = part; x.level = c.level; out.push(x) }
          })
        }
        t.children = out
      }
    }
  })
}

const isCell = (n: PMNode | null | undefined) => !!n && (n.type.spec.tableRole === 'cell' || n.type.spec.tableRole === 'header_cell')

/* ------------------------------------------------------------------ writing */

// the table each source reads as, per schema (editors in tests have their own schema)
const readAs = new WeakMap<Schema, Map<string, PMNode | null>>()
const unchanged = new WeakMap<PMNode, boolean>()

/** True when `node` is exactly what its remembered source reads as, i.e. the table was not edited. */
function isUnchanged(editor: Editor, node: PMNode): boolean {
  const src = node.attrs.source as string | null
  if (!src) return false
  const known = unchanged.get(node)
  if (known !== undefined) return known
  let bySchema = readAs.get(editor.schema)
  if (!bySchema) readAs.set(editor.schema, (bySchema = new Map()))
  let orig = bySchema.get(src)
  if (orig === undefined) {
    try {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const html = (editor.storage as any).markdown.parser.parse(src) as string
      const first = createDocument(html, editor.schema).firstChild
      orig = first && first.type === node.type ? first : null
    } catch {
      orig = null
    }
    bySchema.set(src, orig)
  }
  const same = !!orig && orig.eq(node)
  unchanged.set(node, same)
  return same
}

/**
 * Every `|` gets a backslash. GFM splits a row at each `|` not directly after a `\` and drops that one `\`
 * before inline parsing, so this is right in text (whose own backslashes are already written as `\\`) and
 * in code spans (whose backslashes are literal: code `a\|b` must be written `a\\|b`).
 */
const escapePipes = (s: string) => s.replace(/\|/g, '\\|')

/** One cell as inline Markdown on a single line: blocks inside it are joined with <br/>. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
function cellMarkdown(state: any, cell: PMNode): string {
  const parts: string[] = []
  cell.descendants((n, _pos, parent, index) => {
    // a block leaf such as an image pasted into a cell is written inline (![alt](src)), not dropped
    const leaf = n.isBlock && n.isLeaf && typeof state.nodes?.[n.type.name] === 'function'
    if (!n.isTextblock && !leaf) return true
    // render into a scratch buffer: the leading "x" keeps the text from being treated as a line start
    const out = state.out, closed = state.closed
    state.out = 'x'
    state.closed = null
    if (leaf) state.nodes[n.type.name](state, n, parent, index)
    else state.renderInline(n, false)
    parts.push((state.out as string).slice(1).trim())
    state.out = out
    state.closed = closed
    return false
  })
  return escapePipes(parts.join('<br/>').replace(/\n/g, '<br/>').trim())
}

const DELIM: Record<string, string> = { left: ':---', center: ':---:', right: '---:' }

export const MdTable = Table.extend({
  addOptions() {
    return { ...this.parent!(), renderWrapper: true, allowTableNodeSelection: false }
  },
  addAttributes() {
    return {
      ...this.parent?.(),
      // the table as it was written in the file; never shown in the DOM
      source: { default: null, parseHTML: (el: HTMLElement) => el.getAttribute('data-md'), renderHTML: () => ({}) }
    }
  },
  addStorage() {
    return {
      markdown: {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        serialize(this: { editor: Editor }, state: any, node: PMNode) {
          if (isUnchanged(this.editor, node)) {
            for (const line of (node.attrs.source as string).split('\n')) { state.write(line); state.ensureNewLine() }
            state.closeBlock(node)
            return
          }
          state.inTable = true
          const rows: string[][] = []
          node.forEach((row) => { const cells: string[] = []; row.forEach((c) => { cells.push(cellMarkdown(state, c)) }); rows.push(cells) })
          state.inTable = false
          const width = Math.max(1, ...rows.map((r) => r.length))
          const aligns: (string | null)[] = []
          node.firstChild?.forEach((c) => { aligns.push(c.attrs.align as string | null) })
          const line = (cells: string[]) => `|${Array.from({ length: width }, (_, i) => ` ${cells[i] ?? ''} `).join('|')}|`
          rows.forEach((cells, i) => {
            state.write(line(cells))
            state.ensureNewLine()
            if (i === 0) {
              state.write(line(Array.from({ length: width }, (_, j) => DELIM[aligns[j] ?? ''] ?? '---')))
              state.ensureNewLine()
            }
          })
          state.closeBlock(node)
        },
        parse: { setup: installTableSyntax }
      }
    }
  }
})

/** Line breaks are `\` + newline in text, and <br/> inside a table cell. */
export const MdHardBreak = HardBreak.extend({
  addStorage() {
    return {
      markdown: {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        serialize(state: any, node: PMNode, parent: PMNode, index: number) {
          if (state.inTable) { state.write('<br/>'); return }
          for (let i = index + 1; i < parent.childCount; i++) {
            if (parent.child(i).type !== node.type) { state.write('\\\n'); return }
          }
        },
        parse: {}
      }
    }
  }
})

/** Enter inside a cell is a line break (a GFM cell is one line; the break is written as <br/>). */
const TableKeys = Extension.create({
  name: 'tableKeys',
  priority: 110,
  addKeyboardShortcuts() {
    return {
      Enter: () => {
        const { $from } = this.editor.state.selection
        if ($from.parent.type.name !== 'paragraph' || $from.depth < 2 || !isCell($from.node(-1))) return false
        return this.editor.commands.setHardBreak()
      }
    }
  }
})

// a GFM cell is one line of inline text (plus images written inline): blocks that cannot be written
// there (code blocks, headings, lists, nested tables...) are not allowed in a cell at all
const CELL = '(paragraph | image)+'
const MdTableHeader = TableHeader.extend({ content: CELL })
const MdTableCell = TableCell.extend({ content: CELL })

export const TableExtensions = [MdTable, TableRow, MdTableHeader, MdTableCell, TableKeys]

/** Set the alignment of the whole column holding the cursor (Markdown aligns columns, not cells). */
export function alignColumn(e: Editor, align: 'left' | 'center' | 'right' | null): boolean {
  const { $from } = e.state.selection
  let d = $from.depth
  while (d > 0 && !isCell($from.node(d))) d--
  if (d < 3) return false
  const table = $from.node(d - 2)
  const start = $from.start(d - 2)
  const map = TableMap.get(table)
  const col = map.colCount($from.before(d) - start)
  const tr = e.state.tr
  const seen = new Set<number>()
  for (let row = 0; row < map.height; row++) {
    const p = map.map[row * map.width + col]
    if (seen.has(p)) continue
    seen.add(p)
    const cell = table.nodeAt(p)
    if (cell) tr.setNodeMarkup(start + p, undefined, { ...cell.attrs, align })
  }
  e.view.dispatch(tr)
  e.commands.focus()
  return true
}

/** Position of the table holding the cursor, or null. */
export function tableAt(e: Editor): number | null {
  const { $from } = e.state.selection
  for (let d = $from.depth; d > 0; d--) if ($from.node(d).type.name === 'table') return $from.before(d)
  return null
}
