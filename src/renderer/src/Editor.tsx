import { Fragment, useCallback, useEffect, useRef, useState } from 'react'
import { useEditor, EditorContent } from '@tiptap/react'
import type { Editor as TipTapEditor } from '@tiptap/react'
import { Extension, getMarkRange, mergeAttributes } from '@tiptap/core'
import { NodeSelection, Plugin, PluginKey, TextSelection } from '@tiptap/pm/state'
import { Decoration, DecorationSet } from '@tiptap/pm/view'
import { Fragment as PMFragment, Slice, type Node as PMNode } from '@tiptap/pm/model'
import StarterKit from '@tiptap/starter-kit'
import Image from '@tiptap/extension-image'
import { TaskList, TaskItem } from '@tiptap/extension-list'
import { Markdown } from 'tiptap-markdown'
import { InlineDatabases } from './InlineDb'
import { resolveFromPage, relFromPage, findPage, wikiLinkRangeAt, findUrls, urlRangeAt } from '../../main/linkpaths'
import { LinkEdit } from './LinkEdit'
import { CommentMarks, commentsKey } from './commentMarks'
import type { Thread } from '../../main/comments'
import { Keys } from './keys'
import { askText } from './AskText'
import { tr } from './i18n'
import { CodeBlock } from './codeblock'
import { BlockMenu, selectBlock } from './BlockMenu'
import { DEFAULT_KEYMAP, type Keymap } from '../../main/keymap'
import { TableExtensions, MdHardBreak, alignColumn, tableAt } from './table'
import { Syntax, TextColor, TEXT_COLORS, QuoteRule, FoldHeadingRule, UnderlineMd, Details, Summary, Callout, CALLOUTS, MathBlock, MathInline, Fold } from './blocks'
import { isWeb } from './webapi'
import { ContextMenu, type MenuItem } from './ContextMenu'
import { MIME as TREE_PATH } from './FileTree'

interface Ctx { pickFile: (kind: 'image' | 'file') => void; pickPage: () => void; newDatabase: () => void }
export const GROUPS = ['Cơ bản', 'Code & phương tiện', 'Nâng cao'] as const
interface Cmd { label: string; hint: string; group: (typeof GROUPS)[number]; run: (e: TipTapEditor, ctx: Ctx) => void }

const COMMANDS: Cmd[] = [
  { label: 'Văn bản', hint: '', group: 'Cơ bản', run: (e) => e.chain().focus().setParagraph().run() },
  { label: 'Tiêu đề 1', hint: '#', group: 'Cơ bản', run: (e) => e.chain().focus().setHeading({ level: 1 }).run() },
  { label: 'Tiêu đề 2', hint: '##', group: 'Cơ bản', run: (e) => e.chain().focus().setHeading({ level: 2 }).run() },
  { label: 'Tiêu đề 3', hint: '###', group: 'Cơ bản', run: (e) => e.chain().focus().setHeading({ level: 3 }).run() },
  { label: 'Danh sách chấm', hint: '-', group: 'Cơ bản', run: (e) => e.chain().focus().toggleBulletList().run() },
  { label: 'Danh sách số', hint: '1.', group: 'Cơ bản', run: (e) => e.chain().focus().toggleOrderedList().run() },
  { label: 'Việc cần làm', hint: '[]', group: 'Cơ bản', run: (e) => e.chain().focus().toggleTaskList().run() },
  { label: 'Trích dẫn', hint: '> hoặc "', group: 'Cơ bản', run: (e) => e.chain().focus().toggleBlockquote().run() },
  { label: 'Khối code', hint: '```', group: 'Code & phương tiện', run: (e) => e.chain().focus().toggleCodeBlock().run() },
  { label: 'Đường kẻ', hint: '---', group: 'Cơ bản', run: (e) => e.chain().focus().setHorizontalRule().run() },
  { label: 'Toggle (thu gọn được)', hint: '>-', group: 'Cơ bản', run: (e) => e.chain().focus().setDetails().run() },
  ...Object.entries(CALLOUTS).map(([type, name]): Cmd => ({ label: `Callout: ${name}`, hint: '', group: 'Cơ bản', run: (e) => e.chain().focus().setCallout(type).run() })),
  { label: 'Công thức (khối)', hint: '$$', group: 'Code & phương tiện', run: (e) => e.chain().focus().insertContent({ type: 'mathBlock', attrs: { latex: '' } }).run() },
  { label: 'Công thức (trong dòng)', hint: '$', group: 'Code & phương tiện', run: (e) => e.chain().focus().insertContent({ type: 'mathInline', attrs: { latex: '' } }).run() },
  { label: 'Ảnh', hint: '', group: 'Code & phương tiện', run: (_e, c) => c.pickFile('image') },
  { label: 'File đính kèm', hint: '', group: 'Code & phương tiện', run: (_e, c) => c.pickFile('file') },
  { label: 'Liên kết tới trang', hint: '[[', group: 'Nâng cao', run: (_e, c) => c.pickPage() },
  { label: 'Bảng', hint: '|', group: 'Cơ bản', run: (e) => e.chain().focus().insertTable({ rows: 3, cols: 3, withHeaderRow: true }).run() },
  { label: 'Bảng (database)', hint: '', group: 'Nâng cao', run: (_e, c) => c.newDatabase() }
]

const fold = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/đ/g, 'd')

/** Text typed after a "/" at the start of the current block, or null when the menu should be closed. */
export function slashQuery(blockText: string): string | null {
  const m = /^\/([^\s/]*)$/.exec(blockText)
  return m ? m[1] : null
}

/**
 * Commands matching the typed text, ordered by menu group (the order is the keyboard order too). The Vietnamese
 * label is the key and always matches; the label in the current language matches as well.
 */
export function filterCommands(q: string): Cmd[] {
  const f = fold(q)
  return COMMANDS.filter((c) => fold(c.label).includes(f) || fold(tr(c.label)).includes(f)).sort((a, b) => GROUPS.indexOf(a.group) - GROUPS.indexOf(b.group))
}

/** Where an image written in `pagePath` as `src` can be loaded from. */
export function assetUrl(pagePath: string, src: string): string {
  const rel = resolveFromPage(pagePath, src)
  if (!rel) return src
  const enc = rel.split('/').map(encodeURIComponent).join('/')
  return isWeb() ? new URL(`files/${enc}`, document.baseURI).toString() : `notidian-asset://f/${enc}`
}

/** Text of a text block where every inline node takes one character, so offsets match document positions. */
const blockText = (node: PMNode): string => node.textBetween(0, node.content.size, undefined, '\ufffc')

/**
 * Web addresses typed as plain text look and work like links (hover "Open", Ctrl+click, right-click to edit),
 * without changing the Markdown: the file keeps the address as it was written.
 */
export const BareUrls = Extension.create({
  name: 'bareUrls',
  addProseMirrorPlugins() {
    return [new Plugin({
      key: new PluginKey('bareUrls'),
      props: {
        decorations: (state) => {
          const decos: Decoration[] = []
          const link = state.schema.marks['link']
          const code = state.schema.marks['code']
          state.doc.descendants((node, pos) => {
            if (!node.isTextblock) return true
            if (node.type.spec.code) return false
            for (const u of findUrls(blockText(node))) {
              const from = pos + 1 + u.start
              const to = pos + 1 + u.end
              if ((link && state.doc.rangeHasMark(from, to, link)) || (code && state.doc.rangeHasMark(from, to, code))) continue
              decos.push(Decoration.inline(from, to, { class: 'bareurl', 'data-url': u.url }))
            }
            // [[wiki links]] stay as typed, with the hand pointer of a link
            for (const m of blockText(node).matchAll(/\[\[[^\]\n|]+(?:\|[^\]\n]*)?\]\]/g)) {
              decos.push(Decoration.inline(pos + 1 + (m.index ?? 0), pos + 1 + (m.index ?? 0) + m[0].length, { class: 'wikiref' }))
            }
            return false
          })
          return DecorationSet.create(state.doc, decos)
        }
      }
    })]
  }
})

/**
 * Extensions shared by the editor and its tests. Underline is written as <u>…</u>,
 * toggles as <details>, callouts as `> [!NOTE]`, formulas as $…$ / $$…$$; raw HTML
 * in a page is never parsed (it stays visible text). Image `src` stays relative in the document and in the
 * .md file; only the DOM gets the loadable URL.
 */
export function makeExtensions(pagePath = '', onThread: (id: string) => void = () => {}, getKeymap: () => Keymap = () => DEFAULT_KEYMAP, inlineDb?: () => { pagePath: string; open: (path: string) => void }) {
  // Block-level image with its own serializer: tiptap-markdown's inline-image output can
  // merge the surrounding paragraph into the previous heading, so images are written as
  // their own block followed by a blank line.
  const Img = Image.extend({
    renderHTML({ HTMLAttributes }) {
      return ['img', mergeAttributes(HTMLAttributes, { src: assetUrl(pagePath, String(HTMLAttributes.src ?? '')) })]
    },
    addStorage() {
      return {
        markdown: {
          serialize(state: any, node: any) {
            const alt = String(node.attrs.alt ?? '').replace(/[[\]]/g, '\\$&')
            const src = String(node.attrs.src ?? '').replace(/[()]/g, '\\$&')
            state.write(`![${alt}](${src})`)
            state.closeBlock(node)
          },
          parse: {}
        }
      }
    }
  })
  return [
    // a plain click on a link edits its text; Ctrl+click and the hover "Open" button follow it (handled in the editor)
    StarterKit.configure({ underline: false, codeBlock: false, hardBreak: false, link: { openOnClick: false } }), BareUrls, MdHardBreak, CodeBlock, UnderlineMd, Img, TaskList, TaskItem.configure({ nested: true }),
    Syntax, TextColor, QuoteRule, FoldHeadingRule, Summary, Details, Callout, MathBlock, MathInline, Fold(pagePath), CommentMarks(onThread), Keys(getKeymap),
    ...TableExtensions,
    Markdown.configure({ tightLists: true, html: false }),
    ...(inlineDb ? [InlineDatabases(inlineDb)] : [])
  ]
}

/**
 * Markdown for the document. The serializer escapes brackets, which would turn
 * [[wiki links]] into \[\[...\]\]; put them back so other tools see real links.
 */
export function toMarkdown(e: TipTapEditor): string {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const md = (e.storage as any).markdown.getMarkdown() as string
  return md.replace(/\\\[\\\[([^\]\n]+?)\\\]\\\]/g, '[[$1]]')
}

export interface OutlineItem { level: number; text: string; pos: number }

export function outlineOf(e: TipTapEditor): OutlineItem[] {
  const items: OutlineItem[] = []
  e.state.doc.descendants((node, pos) => {
    if (node.type.name === 'heading' && node.textContent.trim()) items.push({ level: node.attrs.level as number, text: node.textContent, pos })
  })
  return items
}

/** Top-level block under the pointer: where to draw the handle, and the block's position. */
function blockAt(e: TipTapEditor, x: number, y: number, wrap: HTMLElement | null): { top: number; left: number; pos: number } | null {
  const hit = e.view.posAtCoords({ left: Math.max(x, e.view.dom.getBoundingClientRect().left + 4), top: y })
  if (!hit || !wrap) return null
  const $p = e.state.doc.resolve(hit.pos)
  if ($p.depth === 0) return null
  const pos = $p.before(1)
  const dom = e.view.nodeDOM(pos) as HTMLElement | null
  if (!dom || !dom.getBoundingClientRect) return null
  const r = dom.getBoundingClientRect()
  const w = wrap.getBoundingClientRect()
  return { top: r.top - w.top, left: -44, pos } // = width of the two buttons: no gap to cross
}

export interface LinkHover { top: number; left: number; height: number; href: string | null; wiki: string | null; pos?: number }

/** A link found in the document: where it is, what it shows and where it goes. */
export interface DocLink { kind: 'mark' | 'url' | 'wiki'; from: number; to: number; label: string; href: string }

/** The link at a document position: a link mark, a [[wiki link]] or a web address written as plain text. */
export function docLinkAt(e: TipTapEditor, pos: number): DocLink | null {
  const { state } = e
  const $p = state.doc.resolve(Math.max(0, Math.min(pos, state.doc.content.size)))
  const linkType = state.schema.marks['link']
  if (linkType) {
    const r = getMarkRange($p, linkType) ?? (pos > 0 ? getMarkRange(state.doc.resolve(pos - 1), linkType) : undefined)
    if (r) {
      const mark = state.doc.nodeAt(r.from)?.marks.find((m) => m.type === linkType)
      if (mark) return { kind: 'mark', from: r.from, to: r.to, label: state.doc.textBetween(r.from, r.to), href: String(mark.attrs['href'] ?? '') }
    }
  }
  if (!$p.parent.isTextblock || $p.parent.type.spec.code) return null
  const text = blockText($p.parent)
  const start = $p.start()
  const w = wikiLinkRangeAt(text, $p.parentOffset)
  if (w) {
    const m = /^\[\[([^\]\n|]+)(?:\|([^\]\n]*))?\]\]$/.exec(text.slice(w.start, w.end))
    return { kind: 'wiki', from: start + w.start, to: start + w.end, label: (m?.[2] ?? '').trim(), href: w.name }
  }
  const u = urlRangeAt(text, $p.parentOffset)
  if (u) return { kind: 'url', from: start + u.start, to: start + u.end, label: u.url, href: u.url }
  return null
}

/** Put a changed link back: new text and address; an empty address leaves the text as plain text. */
export function writeLink(e: TipTapEditor, l: DocLink, label: string, href: string): void {
  const h = href.trim()
  const text = label.trim() || h || l.label || l.href
  if (l.kind === 'wiki') {
    const out = !h ? text : label.trim() && label.trim() !== h ? `[[${h}|${label.trim()}]]` : `[[${h}]]`
    e.chain().focus().insertContentAt({ from: l.from, to: l.to }, { type: 'text', text: out }).run()
    return
  }
  const node = h ? { type: 'text', text, marks: [{ type: 'link', attrs: { href: h } }] } : { type: 'text', text }
  e.chain().focus().insertContentAt({ from: l.from, to: l.to }, node).run()
}

/**
 * Link under the pointer (an <a> or a [[wiki link]]) and where its "Open" button goes: just after the link's
 * last line, in the wrapper's coordinates. Null when the pointer is not on a link.
 */
export function linkAt(e: TipTapEditor, target: EventTarget | null, x: number, y: number, wrap: HTMLElement | null): LinkHover | null {
  if (!wrap || !(target instanceof Element) || !e.view.dom.contains(target)) return null
  const w = wrap.getBoundingClientRect()
  const place = (r: { right: number; top: number; bottom: number }, href: string | null, wiki: string | null, pos?: number): LinkHover =>
    ({ top: r.top - w.top, left: r.right - w.left, height: r.bottom - r.top, href, wiki, pos })
  const a = target.closest('a')
  if (a && a.getAttribute('href')) {
    const rects = a.getClientRects()
    const r = rects.length ? rects[rects.length - 1] : a.getBoundingClientRect()
    let pos: number | undefined
    try { pos = e.view.posAtDOM(a, 0) } catch { /* not in the document */ }
    return place(r, a.getAttribute('href'), null, pos)
  }
  // the event can name the paragraph rather than the <a> under the pointer: find the link by position too
  const hit = e.view.posAtCoords({ left: x, top: y })
  if (!hit) return null
  const found = docLinkAt(e, hit.pos)
  if (!found) return null
  const from = e.view.coordsAtPos(found.from)
  const to = e.view.coordsAtPos(found.to, -1)
  // the pointer has to be over the link's text, not just before it or past the end of its line
  if (y >= from.top && y <= from.bottom && x < from.left - 1) return null
  if (x > to.right + 1 && y >= to.top && y <= to.bottom) return null
  if (y < from.top - 1 || y > to.bottom + 1) return null
  return place({ right: to.right, top: to.top, bottom: to.bottom }, found.kind === 'wiki' ? null : found.href, found.kind === 'wiki' ? found.href : null, found.from)
}

/**
 * What a file dragged from the sidebar becomes in a page: a link to it (a page by its name, or [[name]] in wiki style;
 * any other file or folder by its file name), opened with Ctrl+click like every link.
 */
export function fileLink(pagePath: string, path: string, linkStyle: 'wiki' | 'markdown'): { type: 'text'; text: string; marks?: { type: 'link'; attrs: { href: string } }[] } {
  const name = path.split('/').pop() ?? path
  const page = /\.md$/i.test(name)
  if (page && linkStyle === 'wiki') return { type: 'text', text: `[[${name.replace(/\.md$/i, '')}]]` }
  return { type: 'text', text: page ? name.replace(/\.md$/i, '') : name, marks: [{ type: 'link', attrs: { href: relFromPage(pagePath, path) } }] }
}

/** Paste the clipboard at the cursor: as it was copied (formatting, images), or as plain text only. */
export async function pasteClipboard(e: TipTapEditor, plain: boolean, attach: (files: File[]) => Promise<void>): Promise<void> {
  e.view.focus()
  if (!plain && navigator.clipboard.read) {
    for (const item of await navigator.clipboard.read()) {
      if (item.types.includes('text/html')) { e.view.pasteHTML(await (await item.getType('text/html')).text()); return }
      const img = item.types.find((t) => t.startsWith('image/'))
      if (img) { const b = await item.getType(img); await attach([new File([b], `ảnh.${img.split('/')[1] || 'png'}`, { type: img })]); return }
    }
  }
  const text = await navigator.clipboard.readText()
  if (!text) return
  if (plain) insertPlain(e, text)
  else e.view.pasteText(text)
}

/**
 * Text inserted exactly as written: no Markdown or paste rules (**x** stays two stars), no bold or italic taken from
 * the cursor; each line becomes a paragraph (in a code block the line breaks stay in the code).
 */
export function insertPlain(e: TipTapEditor, text: string): void {
  const { state } = e.view
  const t = text.replace(/\r\n?/g, '\n')
  const schema = state.schema
  let tr
  if (state.selection.$from.parent.type.spec.code || !t.includes('\n')) {
    tr = t ? state.tr.replaceSelectionWith(schema.text(t), false) : state.tr
  } else {
    const paras = t.split('\n').map((l) => schema.nodes['paragraph'].create(null, l ? schema.text(l) : null))
    tr = state.tr.replaceSelection(new Slice(PMFragment.from(paras), 1, 1))
  }
  e.view.dispatch(tr.setStoredMarks([]).scrollIntoView())
}

/** Empty paragraph after the block at `pos`, with a "/" typed so the insert menu opens. */
export function addBelow(e: TipTapEditor, pos: number): void {
  const node = e.state.doc.nodeAt(pos)
  if (!node) return
  e.chain().focus().insertContentAt(pos + node.nodeSize, { type: 'paragraph', content: [{ type: 'text', text: '/' }] }).run()
}

function dragBlock(e: TipTapEditor, pos: number, ev: DragEvent): void {
  const node = e.state.doc.nodeAt(pos)
  if (!node || !ev.dataTransfer) return
  e.view.dispatch(e.state.tr.setSelection(NodeSelection.create(e.state.doc, pos)))
  const slice = e.state.selection.content()
  const { dom, text } = e.view.serializeForClipboard(slice)
  ev.dataTransfer.clearData()
  ev.dataTransfer.setData('text/html', dom.innerHTML)
  ev.dataTransfer.setData('text/plain', text)
  ev.dataTransfer.effectAllowed = 'copyMove'
  const el = e.view.nodeDOM(pos) as HTMLElement | null
  if (el) ev.dataTransfer.setDragImage(el, 0, 0)
  // ProseMirror treats this as its own drag, so dropping moves the block instead of copying it
  ;(e.view as unknown as { dragging: unknown }).dragging = { slice, move: true }
}

export const BLOCK_TYPES: [string, string][] = [
  ['paragraph', 'Văn bản'], ['h1', 'Tiêu đề 1'], ['h2', 'Tiêu đề 2'], ['h3', 'Tiêu đề 3'],
  ['bullet', 'Danh sách chấm'], ['ordered', 'Danh sách số'], ['task', 'Việc cần làm'], ['quote', 'Trích dẫn'], ['code', 'Khối code']
]

export function blockTypeOf(e: TipTapEditor): string {
  if (e.isActive('heading', { level: 1 })) return 'h1'
  if (e.isActive('heading', { level: 2 })) return 'h2'
  if (e.isActive('heading', { level: 3 })) return 'h3'
  if (e.isActive('taskList')) return 'task'
  if (e.isActive('bulletList')) return 'bullet'
  if (e.isActive('orderedList')) return 'ordered'
  if (e.isActive('blockquote')) return 'quote'
  if (e.isActive('codeBlock')) return 'code'
  return 'paragraph'
}

/** Turn the current block into another type (lists and quotes are lifted out first). */
export function setBlockType(e: TipTapEditor, type: string): void {
  const c = e.chain().focus()
  const lift = () => { for (const l of ['taskList', 'bulletList', 'orderedList'] as const) if (e.isActive(l)) c.liftListItem(l === 'taskList' ? 'taskItem' : 'listItem'); if (e.isActive('blockquote')) c.lift('blockquote') }
  lift()
  switch (type) {
    case 'h1': case 'h2': case 'h3': c.setHeading({ level: Number(type[1]) as 1 | 2 | 3 }); break
    case 'bullet': c.toggleBulletList(); break
    case 'ordered': c.toggleOrderedList(); break
    case 'task': c.toggleTaskList(); break
    case 'quote': c.setParagraph().toggleBlockquote(); break
    case 'code': c.setCodeBlock(); break
    default: c.setParagraph()
  }
  c.run()
}

async function copyCode(e: TipTapEditor, say?: (m: string) => void): Promise<void> {
  const { $from } = e.state.selection
  try {
    await navigator.clipboard.writeText($from.parent.textContent)
    say?.(tr('Đã sao chép khối code'))
  } catch {
    say?.(tr('Không sao chép được vào clipboard'))
  }
}


export interface EditorOpts { markdownShortcuts: boolean; autoClose: boolean; linkPreview: boolean; spellcheck: boolean }
export const DEFAULT_OPTS: EditorOpts = { markdownShortcuts: true, autoClose: true, linkPreview: true, spellcheck: true }
const PAIRS: Record<string, string> = { '(': ')', '[': ']', '{': '}', '"': '"' }

export function Editor({ initial, pagePath, readOnly = false, linkStyle, keymap, opts = DEFAULT_OPTS, threads, onThread, onComment, onNewDatabase, onOpenDatabase, onChange, onSelect, onOutline, onEditor, onNavigate, onPickPage, onMessage, onReveal }: {
  initial: string
  pagePath: string
  /** Shown, not edited: an HKB document HKB writes itself (journal). */
  readOnly?: boolean
  linkStyle: 'wiki' | 'markdown'
  opts?: EditorOpts
  keymap?: Keymap
  threads?: Thread[]
  onThread?: (id: string) => void
  onComment?: () => void
  onNewDatabase?: (insert: (dbPath: string, name: string) => void) => void
  onOpenDatabase?: (path: string) => void
  /** Show a workspace file or folder in the sidebar (from a link to it). */
  onReveal?: (path: string) => void
  onChange: (md: string) => void
  onSelect?: (text: string) => void
  onOutline?: (items: OutlineItem[]) => void
  onEditor?: (e: TipTapEditor) => void
  onNavigate?: (path: string) => void
  onPickPage?: (insert: (path: string) => void) => void
  onMessage?: (msg: string) => void
}) {
  const [menu, setMenu] = useState<{ q: string; x: number; y: number } | null>(null)
  const [sel, setSel] = useState(0)
  const [bar, setBar] = useState<{ x: number; y: number } | null>(null)
  const [handle, setHandle] = useState<{ top: number; left: number; pos: number } | null>(null)
  const [blockMenu, setBlockMenu] = useState<{ pos: number; x: number; y: number; current: string } | null>(null)
  const [linkHover, setLinkHover] = useState<LinkHover | null>(null)
  const [linkEdit, setLinkEdit] = useState<{ x: number; y: number; link: DocLink } | null>(null)
  const [pasteMenu, setPasteMenu] = useState<{ x: number; y: number } | null>(null)
  const wrap = useRef<HTMLDivElement>(null)
  // handlers inside useEditor are created once, so they read the latest state through refs
  const menuRef = useRef(menu)
  const selRef = useRef(sel)
  menuRef.current = menu
  selRef.current = sel
  const editorRef = useRef<TipTapEditor | null>(null)
  const props = useRef({ opts, pagePath, linkStyle, keymap, onNavigate, onPickPage, onMessage, onThread, onComment, onNewDatabase, onOpenDatabase, onReveal })
  props.current = { opts, pagePath, linkStyle, keymap, onNavigate, onPickPage, onMessage, onThread, onComment, onNewDatabase, onOpenDatabase, onReveal }
  const fileInput = useRef<HTMLInputElement>(null)
  const [accept, setAccept] = useState('image/*')

  const attach = async (files: File[]) => {
    const e = editorRef.current
    if (!e) return
    for (const f of files) {
      try {
        const a = await window.api.saveAttachment(props.current.pagePath, f.name || 'ảnh.png', await f.arrayBuffer())
        if (a.image) e.chain().focus().setImage({ src: a.href, alt: a.name }).run()
        else e.chain().focus().insertContent({ type: 'text', text: a.name, marks: [{ type: 'link', attrs: { href: a.href } }] }).run()
      } catch (err) {
        props.current.onMessage?.((err as Error).message)
      }
    }
  }

  const ctx: Ctx = {
    pickFile: (kind) => {
      setAccept(kind === 'image' ? 'image/*' : '')
      setTimeout(() => fileInput.current?.click(), 0)
    },
    pickPage: () => {
      props.current.onPickPage?.((path) => {
        const e = editorRef.current
        if (!e) return
        const name = path.split('/').pop()!.replace(/\.md$/, '')
        if (props.current.linkStyle === 'wiki') e.chain().focus().insertContent(`[[${name}]]`).run()
        else e.chain().focus().insertContent({ type: 'text', text: name, marks: [{ type: 'link', attrs: { href: relFromPage(props.current.pagePath, path) } }] }).run()
      })
    },
    // a database is a folder: the page gets a link to it, and Ctrl+click opens the table
    newDatabase: () => {
      props.current.onNewDatabase?.((dbPath, name) => {
        const e = editorRef.current
        if (!e) return
        e.chain().focus().insertContent({ type: 'text', text: `▦ ${name}`, marks: [{ type: 'link', attrs: { href: relFromPage(props.current.pagePath, dbPath) } }] }).run()
      })
    }
  }

  const apply = (e: TipTapEditor, cmd: Cmd) => {
    const { $from } = e.state.selection
    e.chain().focus().deleteRange({ from: $from.start(), to: $from.pos }).run()
    cmd.run(e, ctx)
    setMenu(null)
  }

  /** The workspace path a link points at; null for a web link or one that leads nowhere. */
  const targetOf = async (href: string | null, wiki: string | null): Promise<string | null> => {
    const p = props.current
    if (wiki !== null) return findPage(wiki, await window.api.allPages(), p.pagePath)
    if (!href || /^[a-z][a-z0-9+.-]*:/i.test(href)) return null
    return resolveFromPage(p.pagePath, href)
  }
  const say = (e: unknown) => props.current.onMessage?.((e as Error).message.replace(/^Error invoking remote method '[^']+': (?:Error: )?/, ''))
  /**
   * What a link does when opened (Ctrl+click, the Open button): a web address in the browser, a page or database here,
   * a folder in the file manager (in the sidebar on the web), any other file with the system's app.
   */
  const open = async (href: string | null, wiki: string | null) => {
    const p = props.current
    if (href && /^https?:\/\//i.test(href)) return window.api.openExternal(href)
    const target = await targetOf(href, wiki)
    if (!target) return p.onMessage?.(wiki !== null ? tr('Không tìm thấy trang “{name}”', { name: wiki }) : tr('Liên kết không hợp lệ'))
    if (target.endsWith('.md')) return p.onNavigate?.(target)
    if ((await window.api.listDatabases()).some((d) => d.path === target)) return p.onOpenDatabase?.(target)
    const kind = await window.api.fileKind(target).catch(() => null)
    if (!kind) return p.onMessage?.(tr('Không tìm thấy “{path}” trong workspace', { path: target }))
    if (kind === 'dir' && isWeb()) return p.onReveal?.(target)
    await window.api.openFile(target).catch(say)
  }
  /** The ways to open a link (right-click on it, or ▾ beside its Open button), and changing it. */
  const [linkMenu, setLinkMenu] = useState<{ x: number; y: number; items: MenuItem[] } | null>(null)
  const showLinkMenu = async (x: number, y: number, href: string | null, wiki: string | null, link: DocLink | null) => {
    const e = editorRef.current
    const p = props.current
    const web = !!href && /^[a-z][a-z0-9+.-]*:/i.test(href)
    const target = web ? null : await targetOf(href, wiki)
    const kind = target ? await window.api.fileKind(target).catch(() => null) : null
    const db = target && kind === 'dir' ? (await window.api.listDatabases()).some((d) => d.path === target) : false
    const items: MenuItem[] = []
    if (web) items.push({ label: tr('Mở liên kết'), onClick: () => void open(href, wiki) })
    else if (target && kind) {
      const page = target.endsWith('.md')
      items.push({
        label: page ? tr('Mở trang') : db ? tr('Mở database') : kind === 'dir' ? (isWeb() ? tr('Hiện ở thanh bên') : tr('Mở thư mục trong Explorer')) : tr('Mở bằng ứng dụng mặc định'),
        onClick: () => void open(href, wiki)
      })
      if (!(kind === 'dir' && isWeb() && !db)) items.push({ label: tr('Hiện ở thanh bên'), onClick: () => p.onReveal?.(target) })
      if (!isWeb()) items.push({ label: tr('Hiện trong Explorer'), onClick: () => void window.api.reveal(target).catch(say) })
    } else items.push({ label: target ? tr('Không tìm thấy “{path}” trong workspace', { path: target }) : tr('Liên kết không hợp lệ'), onClick: () => undefined })
    if (href) items.push({ label: tr('Sao chép địa chỉ'), separator: true, onClick: () => void navigator.clipboard.writeText(target ?? href).catch(say) })
    if (link && e?.isEditable) items.push({ label: tr('Sửa liên kết…'), separator: !href, onClick: () => setLinkEdit({ x, y: y + 8, link }) })
    setLinkMenu({ x, y, items })
  }

  const editor = useEditor({
    extensions: makeExtensions(pagePath, (id) => props.current.onThread?.(id), () => props.current.keymap ?? DEFAULT_KEYMAP, () => ({ pagePath: props.current.pagePath, open: (p) => props.current.onOpenDatabase?.(p) })),
    content: initial,
    editable: !readOnly,
    enableInputRules: opts.markdownShortcuts,
    onCreate: ({ editor: e }) => {
      onEditor?.(e)
      onOutline?.(outlineOf(e))
    },
    editorProps: {
      attributes: { spellcheck: String(opts.spellcheck) },
      // typing ( [ { " writes the pair and keeps the cursor inside; typing the closer steps over it
      handleTextInput: (view, from, to, text) => {
        if (!props.current.opts.autoClose || text.length !== 1) return false
        if (view.state.selection.$from.parent.type.spec.code) return false
        const after = view.state.doc.textBetween(to, Math.min(to + 1, view.state.doc.content.size), '')
        if (from === to && after === text && Object.values(PAIRS).includes(text)) {
          view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, to + 1)))
          return true
        }
        const close = PAIRS[text]
        if (!close) return false
        const picked = view.state.doc.textBetween(from, to, '')
        const tr = view.state.tr.insertText(`${text}${picked}${close}`, from, to)
        view.dispatch(tr.setSelection(TextSelection.create(tr.doc, from + 1 + picked.length)))
        return true
      },
      handleDOMEvents: {
        // the "/" menu closes when the page loses focus (a click outside it)
        blur: () => { if (menuRef.current) setMenu(null); return false },
        // a file or folder dragged from the sidebar can be dropped in the page, as a link
        dragover: (_v, ev) => {
          if (!ev.dataTransfer?.types.includes(TREE_PATH)) return false
          ev.preventDefault()
          ev.dataTransfer.dropEffect = 'link'
          return true
        },
        // right-click on a link: change its text and address; anywhere else: paste as copied or as plain text
        contextmenu: (view, ev) => {
          const e = editorRef.current
          const hit = view.posAtCoords({ left: ev.clientX, top: ev.clientY })
          const a = (ev.target as HTMLElement).closest?.('a')
          const at = a && view.dom.contains(a) ? view.posAtDOM(a, 0) : hit?.pos
          const l = e && at !== undefined ? docLinkAt(e, at) : null
          ev.preventDefault()
          setLinkHover(null)
          if (l) void showLinkMenu(ev.clientX, ev.clientY, l.kind === 'wiki' ? null : l.href, l.kind === 'wiki' ? l.href : null, l)
          else setPasteMenu({ x: ev.clientX, y: ev.clientY })
          return true
        },
        // the link's own address as a tooltip, so a click is not needed to see where it goes
        mouseover: (_v, ev) => {
          if (!props.current.opts.linkPreview) return false
          const a = (ev.target as HTMLElement).closest?.('a, .bareurl') as HTMLElement | null
          if (a && !a.title) a.title = tr('{href}  (Ctrl+click để mở)', { href: a.getAttribute('href') ?? a.dataset['url'] ?? '' })
          return false
        }
      },
      handleKeyDown: (_view, ev) => {
        const m = menuRef.current
        if (!m) return false
        const items = filterCommands(m.q)
        if (ev.key === 'Escape') { setMenu(null); return true }
        if (!items.length) return false
        if (ev.key === 'ArrowDown') { setSel((selRef.current + 1) % items.length); return true }
        if (ev.key === 'ArrowUp') { setSel((selRef.current - 1 + items.length) % items.length); return true }
        if (ev.key === 'Enter') { const e = editorRef.current; if (e) apply(e, items[selRef.current % items.length]); return true }
        return false
      },
      // Ctrl+click follows a link (a plain click keeps editing the text)
      handleClick: (_view, pos, ev) => {
        if (!(ev.ctrlKey || ev.metaKey)) return false
        const a = (ev.target as HTMLElement).closest('a')
        if (a && a.getAttribute('href')) { ev.preventDefault(); void open(a.getAttribute('href'), null); return true }
        const e = editorRef.current
        const l = e ? docLinkAt(e, pos) : null
        if (!l) return false
        ev.preventDefault()
        void open(l.kind === 'wiki' ? null : l.href, l.kind === 'wiki' ? l.href : null)
        return true
      },
      handlePaste: (_view, ev) => {
        const files = [...(ev.clipboardData?.files ?? [])]
        if (!files.length) return false
        void attach(files)
        return true
      },
      handleDrop: (view, ev) => {
        const path = ev.dataTransfer?.getData(TREE_PATH)
        if (path) {
          ev.preventDefault()
          const at = view.posAtCoords({ left: ev.clientX, top: ev.clientY })?.pos ?? view.state.selection.from
          const p = props.current
          // a space on each side, so the link does not run into the words around it
          const before = at > 0 ? view.state.doc.textBetween(at - 1, at, '\n', '\n') : '\n'
          const lead = /\s/.test(before) || before === '' ? [] : [{ type: 'text', text: ' ' }]
          editorRef.current?.chain().focus().insertContentAt(at, [...lead, fileLink(p.pagePath, path, p.linkStyle), { type: 'text', text: ' ' }]).run()
          return true
        }
        const files = [...(ev.dataTransfer?.files ?? [])]
        if (!files.length) return false
        ev.preventDefault()
        void attach(files)
        return true
      }
    },
    onUpdate: ({ editor: e }) => {
      onChange(toMarkdown(e))
      onOutline?.(outlineOf(e))
      const { $from, empty } = e.state.selection
      const q = empty ? slashQuery($from.parent.textContent) : null
      if (q === null) return setMenu(null)
      const c = e.view.coordsAtPos($from.pos)
      setSel(0)
      setMenu({ q, x: c.left, y: c.bottom + 4 })
    },
    onSelectionUpdate: ({ editor: e }) => {
      const { from, to, empty } = e.state.selection
      // a click elsewhere in the page moves the cursor out of the "/" text: close the menu
      if (menuRef.current && (!empty || slashQuery(e.state.selection.$from.parent.textContent) === null)) setMenu(null)
      onSelect?.(empty ? '' : e.state.doc.textBetween(from, to, ' '))
      const table = tableAt(e)
      if (empty && !e.isActive('callout') && table === null) return setBar(null)
      // in a table the bar sits above the table, so it never covers the row being typed in
      const dom = table !== null && empty ? (e.view.nodeDOM(table) as HTMLElement | null) : null
      const c = dom?.getBoundingClientRect ? dom.getBoundingClientRect() : e.view.coordsAtPos(from)
      setBar({ x: c.left, y: Math.max(c.top - 46, 4) })
    }
  })
  editorRef.current = editor
  // show the open threads' quoted text as highlights
  useEffect(() => {
    if (editor && !editor.isDestroyed) editor.view.dispatch(editor.state.tr.setMeta(commentsKey, threads ?? []))
  }, [editor, threads])

  const closeBlockMenu = useCallback(() => setBlockMenu(null), [])
  const items = menu ? filterCommands(menu.q) : []
  const fmt = (label: string, aria: string, active: boolean, run: () => void) => (
    <button
      aria-label={aria}
      aria-pressed={active}
      className={active ? 'on' : ''}
      onMouseDown={(ev) => { ev.preventDefault(); run(); setBar((b) => (b ? { ...b } : b)) }}
    >{label}</button>
  )
  const setLink = async () => {
    if (!editor) return
    const prev = editor.getAttributes('link').href as string | undefined
    const url = await askText(tr('Địa chỉ liên kết (để trống để gỡ)'), prev ?? 'https://')
    if (url === null || editor.isDestroyed) return
    if (url.trim() === '') editor.chain().focus().unsetLink().run()
    else editor.chain().focus().extendMarkRange('link').setLink({ href: url.trim() }).run()
  }

  return (
    <>
      <div
        ref={wrap}
        className="editorwrap"
        onMouseMove={(ev) => {
          if (!editor || editor.isDestroyed) return
          setHandle(blockAt(editor, ev.clientX, ev.clientY, wrap.current))
          // over the Open button itself: keep it where it is
          if ((ev.target as Element).closest?.('.linkopen')) return
          const l = linkAt(editor, ev.target, ev.clientX, ev.clientY, wrap.current)
          setLinkHover((cur) => (cur && l && cur.top === l.top && cur.left === l.left && cur.href === l.href && cur.wiki === l.wiki ? cur : l))
        }}
        onMouseLeave={() => { setHandle(null); setLinkHover(null) }}
      >
        <EditorContent editor={editor} />
        {editor && handle && editor.isEditable && (
          <div className="handle" style={{ top: handle.top, left: handle.left }}>
            <button aria-label={tr('Thêm block bên dưới')} title={tr('Thêm block bên dưới')} onMouseDown={(ev) => { ev.preventDefault(); addBelow(editor, handle.pos) }}>+</button>
            <button aria-label={tr('Kéo để di chuyển block')} title={tr('Kéo để di chuyển, bấm để mở menu')} draggable onDragStart={(ev) => dragBlock(editor, handle.pos, ev.nativeEvent)} onClick={(ev) => { const r = ev.currentTarget.getBoundingClientRect(); selectBlock(editor, handle.pos); setBlockMenu({ pos: handle.pos, x: r.left, y: r.bottom + 4, current: blockTypeOf(editor) }) }}>⋮⋮</button>
          </div>
        )}
        {editor && linkHover && (
          <span className="linkopen" style={{ top: linkHover.top + Math.max(0, (linkHover.height - 20) / 2), left: linkHover.left }}>
            <button
              title={linkHover.href ?? `[[${linkHover.wiki}]]`}
              aria-label={tr('Mở liên kết {href}', { href: linkHover.href ?? linkHover.wiki ?? '' })}
              onMouseDown={(ev) => ev.preventDefault()}
              onClick={() => { const l = linkHover; setLinkHover(null); void open(l.href, l.wiki) }}
            >{tr('Mở')} ↗</button>
            <button
              title={tr('Cách mở khác')}
              aria-label={tr('Cách mở khác')}
              onMouseDown={(ev) => ev.preventDefault()}
              onClick={(ev) => {
                const l = linkHover
                const r = ev.currentTarget.getBoundingClientRect()
                setLinkHover(null)
                void showLinkMenu(r.left, r.bottom + 2, l.href, l.wiki, l.pos !== undefined ? docLinkAt(editor, l.pos) : null)
              }}
            >▾</button>
          </span>
        )}
      </div>
      <input
        ref={fileInput}
        type="file"
        hidden
        multiple
        accept={accept}
        aria-label={tr('Chọn tệp đính kèm')}
        onChange={(e) => { void attach([...(e.target.files ?? [])]); e.target.value = '' }}
      />
      {editor && bar && (
        <div role="toolbar" aria-label={tr('Định dạng văn bản')} className="fmtbar" style={{ left: bar.x, top: bar.y }}>
          <select aria-label={tr('Loại block')} value={blockTypeOf(editor)} onChange={(ev) => setBlockType(editor, ev.target.value)}>
            {BLOCK_TYPES.map(([id, label]) => <option key={id} value={id}>{tr(label)}</option>)}
          </select>
          {fmt('B', tr('In đậm (Ctrl B)'), editor.isActive('bold'), () => editor.chain().focus().toggleBold().run())}
          {fmt('I', tr('In nghiêng (Ctrl I)'), editor.isActive('italic'), () => editor.chain().focus().toggleItalic().run())}
          {fmt('U', tr('Gạch chân (Ctrl U)'), editor.isActive('underline'), () => editor.chain().focus().toggleUnderline().run())}
          {fmt('S', tr('Gạch ngang'), editor.isActive('strike'), () => editor.chain().focus().toggleStrike().run())}
          {fmt('</>', tr('Code nội dòng (Ctrl E)'), editor.isActive('code'), () => editor.chain().focus().toggleCode().run())}
          {fmt('↗', tr('Liên kết'), editor.isActive('link'), setLink)}
          <select aria-label={tr('Màu chữ')} value={(editor.getAttributes('textColor').color as string) ?? ''} onChange={(ev) => (ev.target.value ? editor.chain().focus().setTextColor(ev.target.value).run() : editor.chain().focus().unsetTextColor().run())}>
            <option value="">{tr('Màu chữ')}</option>
            {Object.entries(TEXT_COLORS).map(([id, label]) => <option key={id} value={id}>{tr(label)}</option>)}
          </select>
          {onComment && fmt('💬', tr('Bình luận về đoạn này'), false, onComment)}
          {tableAt(editor) !== null && (
            <span className="tablebtns" role="group" aria-label={tr('Bảng')}>
              {fmt('+↓', tr('Thêm hàng bên dưới'), false, () => editor.chain().focus().addRowAfter().run())}
              {fmt('+→', tr('Thêm cột bên phải'), false, () => editor.chain().focus().addColumnAfter().run())}
              {fmt('−↓', tr('Xoá hàng'), false, () => editor.chain().focus().deleteRow().run())}
              {fmt('−→', tr('Xoá cột'), false, () => editor.chain().focus().deleteColumn().run())}
              {fmt('⇤', tr('Căn trái cột'), editor.isActive('tableCell', { align: 'left' }) || editor.isActive('tableHeader', { align: 'left' }), () => alignColumn(editor, 'left'))}
              {fmt('↔', tr('Căn giữa cột'), editor.isActive('tableCell', { align: 'center' }) || editor.isActive('tableHeader', { align: 'center' }), () => alignColumn(editor, 'center'))}
              {fmt('⇥', tr('Căn phải cột'), editor.isActive('tableCell', { align: 'right' }) || editor.isActive('tableHeader', { align: 'right' }), () => alignColumn(editor, 'right'))}
              {fmt('🗑', tr('Xoá bảng'), false, () => editor.chain().focus().deleteTable().run())}
            </span>
          )}
          {editor.isActive('callout') && (
            <select
              aria-label={tr('Loại callout')}
              value={(editor.getAttributes('callout').type as string) ?? 'note'}
              onChange={(e) => editor.chain().focus().updateAttributes('callout', { type: e.target.value }).run()}
            >
              {Object.entries(CALLOUTS).map(([t, n]) => <option key={t} value={t}>{tr(n)}</option>)}
            </select>
          )}
        </div>
      )}
      {editor && pasteMenu && (
        <ContextMenu x={pasteMenu.x} y={pasteMenu.y} onClose={() => setPasteMenu(null)} items={[
          ...(editor.state.selection.empty ? [] : [
            { label: tr('Cắt'), onClick: () => { editor.view.focus(); document.execCommand('cut') } },
            { label: tr('Sao chép'), onClick: () => { editor.view.focus(); document.execCommand('copy') } }
          ]),
          { label: tr('Dán'), separator: !editor.state.selection.empty, onClick: () => { void pasteClipboard(editor, false, attach).catch(() => props.current.onMessage?.(tr('Không đọc được clipboard: dùng Ctrl+V'))) } },
          { label: tr('Dán không định dạng'), onClick: () => { void pasteClipboard(editor, true, attach).catch(() => props.current.onMessage?.(tr('Không đọc được clipboard: dùng Ctrl+Shift+V'))) } }
        ]} />
      )}
      {editor && blockMenu && (
        <BlockMenu
          editor={editor}
          {...blockMenu}
          turnInto={(type) => { selectBlock(editor, blockMenu.pos); setBlockType(editor, type) }}
          onCopy={() => { selectBlock(editor, blockMenu.pos); void copyCode(editor, props.current.onMessage) }}
          onClose={closeBlockMenu}
        />
      )}
      {linkMenu && <ContextMenu x={linkMenu.x} y={linkMenu.y} items={linkMenu.items} onClose={() => setLinkMenu(null)} />}
      {editor && linkEdit && (
        <LinkEdit x={linkEdit.x} y={linkEdit.y} label={linkEdit.link.label} href={linkEdit.link.href} wiki={linkEdit.link.kind === 'wiki'}
          onSave={(label, href) => { if (!editor.isDestroyed) writeLink(editor, linkEdit.link, label, href) }}
          onClose={() => setLinkEdit(null)} />
      )}
      {menu && (
        <div role="listbox" aria-label={tr('Chèn block')} className="slash" style={{ left: menu.x, top: menu.y }}>
          {items.length === 0 && <div className="status" style={{ padding: 8 }}>{tr('Không có lệnh phù hợp')}</div>}
          {items.map((c, i) => (
            <Fragment key={c.label}>
              {(i === 0 || items[i - 1].group !== c.group) && <div className="slash-group" aria-hidden="true">{tr(c.group)}</div>}
            <button
              role="option"
              aria-selected={i === sel % items.length}
              className={i === sel % items.length ? 'sel' : ''}
              onMouseDown={(ev) => { ev.preventDefault(); if (editor) apply(editor, c) }}
              onMouseEnter={() => setSel(i)}
            >
              <span>{tr(c.label)}</span>
              <span className="path">{tr(c.hint)}</span>
            </button>
            </Fragment>
          ))}
        </div>
      )}
    </>
  )
}
