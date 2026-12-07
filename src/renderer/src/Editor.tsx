import { useRef, useState } from 'react'
import { useEditor, EditorContent } from '@tiptap/react'
import type { Editor as TipTapEditor } from '@tiptap/react'
import StarterKit from '@tiptap/starter-kit'
import { Markdown } from 'tiptap-markdown'

interface Cmd { label: string; hint: string; run: (e: TipTapEditor) => void }

const COMMANDS: Cmd[] = [
  { label: 'Văn bản', hint: '', run: (e) => e.chain().focus().setParagraph().run() },
  { label: 'Tiêu đề 1', hint: '#', run: (e) => e.chain().focus().setHeading({ level: 1 }).run() },
  { label: 'Tiêu đề 2', hint: '##', run: (e) => e.chain().focus().setHeading({ level: 2 }).run() },
  { label: 'Tiêu đề 3', hint: '###', run: (e) => e.chain().focus().setHeading({ level: 3 }).run() },
  { label: 'Danh sách chấm', hint: '-', run: (e) => e.chain().focus().toggleBulletList().run() },
  { label: 'Danh sách số', hint: '1.', run: (e) => e.chain().focus().toggleOrderedList().run() },
  { label: 'Trích dẫn', hint: '>', run: (e) => e.chain().focus().toggleBlockquote().run() },
  { label: 'Khối code', hint: '```', run: (e) => e.chain().focus().toggleCodeBlock().run() },
  { label: 'Đường kẻ', hint: '---', run: (e) => e.chain().focus().setHorizontalRule().run() }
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

export function Editor({ initial, onChange, onSelect }: { initial: string; onChange: (md: string) => void; onSelect?: (text: string) => void }) {
  const [menu, setMenu] = useState<{ q: string; x: number; y: number } | null>(null)
  const [sel, setSel] = useState(0)
  // handleKeyDown is created once, so it reads the latest menu state through refs
  const menuRef = useRef(menu)
  const selRef = useRef(sel)
  menuRef.current = menu
  selRef.current = sel

  const apply = (e: TipTapEditor, cmd: Cmd) => {
    const { $from } = e.state.selection
    e.chain().focus().deleteRange({ from: $from.start(), to: $from.pos }).run()
    cmd.run(e)
    setMenu(null)
  }

  const editor = useEditor({
    extensions: [StarterKit, Markdown],
    content: initial,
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
      }
    },
    onUpdate: ({ editor: e }) => {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      onChange((e.storage as any).markdown.getMarkdown())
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
    }
  })
  const editorRef = useRef<TipTapEditor | null>(null)
  editorRef.current = editor

  const items = menu ? filterCommands(menu.q) : []
  return (
    <>
      <EditorContent editor={editor} />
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
