import { useEffect, useRef, useState } from 'react'
import { useEditor, EditorContent } from '@tiptap/react'
import type { Editor as TipTapEditor } from '@tiptap/react'
import { mergeAttributes } from '@tiptap/core'
import StarterKit from '@tiptap/starter-kit'
import Image from '@tiptap/extension-image'
import { TaskList, TaskItem } from '@tiptap/extension-list'
import { Markdown } from 'tiptap-markdown'
import { resolveFromPage, relFromPage, findPage, wikiLinkAt } from '../../main/linkpaths'
import { CommentMarks, commentsKey } from './commentMarks'
import type { Thread } from '../../main/comments'
import { Keys } from './keys'
import { DEFAULT_KEYMAP, type Keymap } from '../../main/keymap'
import { Syntax, UnderlineMd, Details, Summary, Callout, CALLOUTS, MathBlock, MathInline, Fold } from './blocks'

interface Ctx { pickFile: (kind: 'image' | 'file') => void; pickPage: () => void }
interface Cmd { label: string; hint: string; run: (e: TipTapEditor, ctx: Ctx) => void }

const COMMANDS: Cmd[] = [
  { label: 'Văn bản', hint: '', run: (e) => e.chain().focus().setParagraph().run() },
  { label: 'Tiêu đề 1', hint: '#', run: (e) => e.chain().focus().setHeading({ level: 1 }).run() },
  { label: 'Tiêu đề 2', hint: '##', run: (e) => e.chain().focus().setHeading({ level: 2 }).run() },
  { label: 'Tiêu đề 3', hint: '###', run: (e) => e.chain().focus().setHeading({ level: 3 }).run() },
  { label: 'Danh sách chấm', hint: '-', run: (e) => e.chain().focus().toggleBulletList().run() },
  { label: 'Danh sách số', hint: '1.', run: (e) => e.chain().focus().toggleOrderedList().run() },
  { label: 'Việc cần làm', hint: '[]', run: (e) => e.chain().focus().toggleTaskList().run() },
  { label: 'Trích dẫn', hint: '>', run: (e) => e.chain().focus().toggleBlockquote().run() },
  { label: 'Khối code', hint: '```', run: (e) => e.chain().focus().toggleCodeBlock().run() },
  { label: 'Đường kẻ', hint: '---', run: (e) => e.chain().focus().setHorizontalRule().run() },
  { label: 'Toggle (thu gọn được)', hint: '>-', run: (e) => e.chain().focus().setDetails().run() },
  ...Object.entries(CALLOUTS).map(([type, name]): Cmd => ({ label: `Callout: ${name}`, hint: '', run: (e) => e.chain().focus().setCallout(type).run() })),
  { label: 'Công thức (khối)', hint: '$$', run: (e) => e.chain().focus().insertContent({ type: 'mathBlock', attrs: { latex: '' } }).run() },
  { label: 'Công thức (trong dòng)', hint: '$', run: (e) => e.chain().focus().insertContent({ type: 'mathInline', attrs: { latex: '' } }).run() },
  { label: 'Ảnh', hint: '', run: (_e, c) => c.pickFile('image') },
  { label: 'File đính kèm', hint: '', run: (_e, c) => c.pickFile('file') },
  { label: 'Liên kết tới trang', hint: '[[', run: (_e, c) => c.pickPage() }
]

const fold = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/đ/g, 'd').toLowerCase()

/** Text typed after a "/" at the start of the current block, or null when the menu should be closed. */
export function slashQuery(blockText: string): string | null {
  const m = /^\/([^\s/]*)$/.exec(blockText)
  return m ? m[1] : null
}

export function filterCommands(q: string): Cmd[] {
  const f = fold(q)
  return COMMANDS.filter((c) => fold(c.label).includes(f))
}

/** Where an image written in `pagePath` as `src` can be loaded from. */
export function assetUrl(pagePath: string, src: string): string {
  const rel = resolveFromPage(pagePath, src)
  return rel ? `notidian-asset://f/${rel.split('/').map(encodeURIComponent).join('/')}` : src
}

/**
 * Extensions shared by the editor and its tests. Underline is written as <u>…</u>,
 * toggles as <details>, callouts as `> [!NOTE]`, formulas as $…$ / $$…$$; raw HTML
 * in a page is never parsed (it stays visible text). Image `src` stays relative in the document and in the
 * .md file; only the DOM gets the loadable URL.
 */
export function makeExtensions(pagePath = '', onThread: (id: string) => void = () => {}, getKeymap: () => Keymap = () => DEFAULT_KEYMAP) {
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
    StarterKit.configure({ underline: false }), UnderlineMd, Img, TaskList, TaskItem.configure({ nested: true }),
    Syntax, Summary, Details, Callout, MathBlock, MathInline, Fold(pagePath), CommentMarks(onThread), Keys(getKeymap),
    Markdown.configure({ tightLists: true, html: false })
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

const LANGS = ['', 'javascript', 'typescript', 'json', 'html', 'css', 'python', 'bash', 'sql', 'yaml', 'markdown']

export function Editor({ initial, pagePath, linkStyle, keymap, threads, onThread, onComment, onChange, onSelect, onOutline, onEditor, onNavigate, onPickPage, onMessage }: {
  initial: string
  pagePath: string
  linkStyle: 'wiki' | 'markdown'
  keymap?: Keymap
  threads?: Thread[]
  onThread?: (id: string) => void
  onComment?: () => void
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
  // handlers inside useEditor are created once, so they read the latest state through refs
  const menuRef = useRef(menu)
  const selRef = useRef(sel)
  menuRef.current = menu
  selRef.current = sel
  const editorRef = useRef<TipTapEditor | null>(null)
  const props = useRef({ pagePath, linkStyle, keymap, onNavigate, onPickPage, onMessage, onThread, onComment })
  props.current = { pagePath, linkStyle, keymap, onNavigate, onPickPage, onMessage, onThread, onComment }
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
    }
  }

  const apply = (e: TipTapEditor, cmd: Cmd) => {
    const { $from } = e.state.selection
    e.chain().focus().deleteRange({ from: $from.start(), to: $from.pos }).run()
    cmd.run(e, ctx)
    setMenu(null)
  }

  const open = async (href: string | null, wiki: string | null) => {
    const p = props.current
    if (href && /^https?:\/\//i.test(href)) return window.api.openExternal(href)
    const pages = await window.api.allPages()
    const target = wiki !== null ? findPage(wiki, pages, p.pagePath) : href ? resolveFromPage(p.pagePath, href) : null
    if (!target) return p.onMessage?.(wiki !== null ? `Không tìm thấy trang “${wiki}”` : 'Liên kết không hợp lệ')
    if (target.endsWith('.md')) p.onNavigate?.(target)
    else await window.api.openFile(target).catch((e) => p.onMessage?.((e as Error).message))
  }

  const editor = useEditor({
    extensions: makeExtensions(pagePath, (id) => props.current.onThread?.(id), () => props.current.keymap ?? DEFAULT_KEYMAP),
    content: initial,
    onCreate: ({ editor: e }) => {
      onEditor?.(e)
      onOutline?.(outlineOf(e))
    },
    editorProps: {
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
      handleClick: (view, pos, ev) => {
        if (!(ev.ctrlKey || ev.metaKey)) return false
        const a = (ev.target as HTMLElement).closest('a')
        if (a) { ev.preventDefault(); void open(a.getAttribute('href'), null); return true }
        const $pos = view.state.doc.resolve(pos)
        const name = wikiLinkAt($pos.parent.textContent, $pos.parentOffset)
        if (name) { void open(null, name); return true }
        return false
      },
      handlePaste: (_view, ev) => {
        const files = [...(ev.clipboardData?.files ?? [])]
        if (!files.length) return false
        void attach(files)
        return true
      },
      handleDrop: (_view, ev) => {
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
      onSelect?.(empty ? '' : e.state.doc.textBetween(from, to, ' '))
      if (empty && !e.isActive('codeBlock') && !e.isActive('callout')) return setBar(null)
      const c = e.view.coordsAtPos(from)
      setBar({ x: c.left, y: Math.max(c.top - 46, 4) })
    }
  })
  editorRef.current = editor
  // show the open threads' quoted text as highlights
  useEffect(() => {
    if (editor && !editor.isDestroyed) editor.view.dispatch(editor.state.tr.setMeta(commentsKey, threads ?? []))
  }, [editor, threads])

  const items = menu ? filterCommands(menu.q) : []
  const fmt = (label: string, aria: string, active: boolean, run: () => void) => (
    <button
      aria-label={aria}
      aria-pressed={active}
      className={active ? 'on' : ''}
      onMouseDown={(ev) => { ev.preventDefault(); run(); setBar((b) => (b ? { ...b } : b)) }}
    >{label}</button>
  )
  const setLink = () => {
    if (!editor) return
    const prev = editor.getAttributes('link').href as string | undefined
    const url = window.prompt('Địa chỉ liên kết (để trống để gỡ)', prev ?? 'https://')
    if (url === null) return
    if (url.trim() === '') editor.chain().focus().unsetLink().run()
    else editor.chain().focus().extendMarkRange('link').setLink({ href: url.trim() }).run()
  }

  return (
    <>
      <EditorContent editor={editor} />
      <input
        ref={fileInput}
        type="file"
        hidden
        multiple
        accept={accept}
        aria-label="Chọn tệp đính kèm"
        onChange={(e) => { void attach([...(e.target.files ?? [])]); e.target.value = '' }}
      />
      {editor && bar && (
        <div role="toolbar" aria-label="Định dạng văn bản" className="fmtbar" style={{ left: bar.x, top: bar.y }}>
          {fmt('B', 'In đậm (Ctrl B)', editor.isActive('bold'), () => editor.chain().focus().toggleBold().run())}
          {fmt('I', 'In nghiêng (Ctrl I)', editor.isActive('italic'), () => editor.chain().focus().toggleItalic().run())}
          {fmt('U', 'Gạch chân (Ctrl U)', editor.isActive('underline'), () => editor.chain().focus().toggleUnderline().run())}
          {fmt('S', 'Gạch ngang', editor.isActive('strike'), () => editor.chain().focus().toggleStrike().run())}
          {fmt('</>', 'Code nội dòng (Ctrl E)', editor.isActive('code'), () => editor.chain().focus().toggleCode().run())}
          {fmt('↗', 'Liên kết', editor.isActive('link'), setLink)}
          {onComment && fmt('💬', 'Bình luận về đoạn này', false, onComment)}
          {editor.isActive('callout') && (
            <select
              aria-label="Loại callout"
              value={(editor.getAttributes('callout').type as string) ?? 'note'}
              onChange={(e) => editor.chain().focus().updateAttributes('callout', { type: e.target.value }).run()}
            >
              {Object.entries(CALLOUTS).map(([t, n]) => <option key={t} value={t}>{n}</option>)}
            </select>
          )}
          {editor.isActive('codeBlock') && (
            <select
              aria-label="Ngôn ngữ khối code"
              value={(editor.getAttributes('codeBlock').language as string) ?? ''}
              onChange={(e) => editor.chain().focus().updateAttributes('codeBlock', { language: e.target.value || null }).run()}
            >
              {LANGS.map((l) => <option key={l} value={l}>{l || 'Văn bản'}</option>)}
            </select>
          )}
        </div>
      )}
      {menu && (
        <div role="listbox" aria-label="Chèn block" className="slash" style={{ left: menu.x, top: menu.y }}>
          {items.length === 0 && <div className="status" style={{ padding: 8 }}>Không có lệnh phù hợp</div>}
          {items.map((c, i) => (
            <button
              key={c.label}
              role="option"
              aria-selected={i === sel % items.length}
              className={i === sel % items.length ? 'sel' : ''}
              onMouseDown={(ev) => { ev.preventDefault(); if (editor) apply(editor, c) }}
              onMouseEnter={() => setSel(i)}
            >
              <span>{c.label}</span>
              <span className="path">{c.hint}</span>
            </button>
          ))}
        </div>
      )}
    </>
  )
}
