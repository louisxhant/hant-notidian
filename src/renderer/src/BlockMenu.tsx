import { useEffect, useRef, useState } from 'react'
import type { Editor as TipTapEditor } from '@tiptap/react'
import { TextSelection } from '@tiptap/pm/state'
import { tr } from './i18n'
import { LanguagePicker } from './codeblock'

export const TURN_INTO: [string, string, string][] = [
  ['paragraph', 'Văn bản', 'T'], ['h1', 'Tiêu đề 1', 'H1'], ['h2', 'Tiêu đề 2', 'H2'], ['h3', 'Tiêu đề 3', 'H3'],
  ['bullet', 'Danh sách chấm', '•'], ['ordered', 'Danh sách số', '1.'], ['task', 'Việc cần làm', '☑'], ['quote', 'Trích dẫn', '❝'], ['code', 'Khối code', '</>']
]

/** Put the cursor inside the block at `pos`, so commands act on it. */
export function selectBlock(e: TipTapEditor, pos: number): void {
  const $p = e.state.doc.resolve(Math.min(pos + 1, e.state.doc.content.size))
  e.view.dispatch(e.state.tr.setSelection(TextSelection.near($p)))
}

export function duplicateBlock(e: TipTapEditor, pos: number): void {
  const node = e.state.doc.nodeAt(pos)
  if (node) e.chain().focus().insertContentAt(pos + node.nodeSize, node.toJSON()).run()
}

export function deleteBlock(e: TipTapEditor, pos: number): void {
  const node = e.state.doc.nodeAt(pos)
  if (node) e.chain().focus().deleteRange({ from: pos, to: pos + node.nodeSize }).run()
}

interface Item { id: string; label: string; icon: string; hint?: string; danger?: boolean; sub?: 'turn' | 'lang'; run?: () => void }

/** Notion-style block menu, opened from the ⋮⋮ handle: search, Turn into ▸, Language ▸, copy, duplicate, delete. */
export function BlockMenu({ editor, pos, x, y, current, turnInto, onCopy, onClose }: {
  editor: TipTapEditor
  pos: number
  x: number
  y: number
  current: string
  turnInto: (type: string) => void
  onCopy: () => void
  onClose: () => void
}) {
  const node = editor.state.doc.nodeAt(pos)
  const isCode = node?.type.name === 'codeBlock'
  const [q, setQ] = useState('')
  const [sel, setSel] = useState(0)
  const [sub, setSub] = useState<'turn' | 'lang' | null>(null)
  const box = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const away = (ev: MouseEvent) => { if (!box.current?.contains(ev.target as Node)) onClose() }
    document.addEventListener('mousedown', away)
    window.addEventListener('blur', onClose)
    return () => { document.removeEventListener('mousedown', away); window.removeEventListener('blur', onClose) }
  }, [onClose])
  const done = (fn: () => void) => () => { fn(); onClose() }
  const main: Item[] = [
    { id: 'turn', label: tr('Đổi thành'), icon: '⇄', sub: 'turn' },
    ...(isCode ? [
      { id: 'lang', label: tr('Ngôn ngữ'), icon: '{}', sub: 'lang' as const },
      { id: 'copy', label: tr('Sao chép code'), icon: '⧉', run: done(onCopy) }
    ] : []),
    { id: 'dup', label: tr('Nhân bản'), icon: '⧉', hint: 'Ctrl+D', run: done(() => duplicateBlock(editor, pos)) },
    { id: 'del', label: tr('Xoá'), icon: '🗑', hint: 'Del', danger: true, run: done(() => deleteBlock(editor, pos)) }
  ]
  const types: Item[] = TURN_INTO.map(([id, label, icon]) => ({ id, label: tr(label), icon, run: done(() => turnInto(id)) }))
  // typing searches every action, the block types included, like Notion
  const list = q ? [...types.map((t) => ({ ...t, label: `${tr('Đổi thành')}: ${t.label}` })), ...main.filter((m) => !m.sub)].filter((i) => i.label.toLowerCase().includes(q.toLowerCase())) : main
  const open = (i: Item | undefined) => { if (!i) return; if (i.sub) setSub(i.sub); else i.run?.() }
  const left = Math.min(x, window.innerWidth - 260)
  const top = Math.min(y, window.innerHeight - 320)
  return (
    <div ref={box} className="blockmenu" style={{ left, top }} role="menu" onMouseDown={(ev) => ev.stopPropagation()}>
      <input
        autoFocus
        placeholder={tr('Tìm thao tác…')}
        aria-label={tr('Tìm thao tác…')}
        value={q}
        onChange={(ev) => { setQ(ev.target.value); setSel(0); setSub(null) }}
        onKeyDown={(ev) => {
          if (ev.key === 'ArrowDown') { ev.preventDefault(); setSel((s) => (s + 1) % Math.max(list.length, 1)) }
          else if (ev.key === 'ArrowUp') { ev.preventDefault(); setSel((s) => (s - 1 + list.length) % Math.max(list.length, 1)) }
          else if (ev.key === 'Enter' || ev.key === 'ArrowRight') { ev.preventDefault(); open(list[sel]) }
          else if (ev.key === 'Escape') { ev.preventDefault(); if (sub) setSub(null); else onClose() }
        }}
      />
      {!q && <div className="menu-group">{isCode ? tr('Khối code') : tr('Block')}</div>}
      {list.map((i, n) => (
        <button
          key={i.id}
          role="menuitem"
          className={`${n === sel ? 'sel' : ''}${i.danger ? ' danger' : ''}${sub && i.sub === sub ? ' open' : ''}`}
          onMouseEnter={() => { setSel(n); setSub(i.sub ?? null) }}
          onClick={() => open(i)}
        >
          <span className="mi">{i.icon}</span>
          <span className="ml">{i.label}</span>
          {i.sub ? <span className="mh">›</span> : i.hint ? <span className="mh">{i.hint}</span> : null}
        </button>
      ))}
      {!list.length && <div className="status" style={{ padding: 8 }}>{tr('Không có lệnh phù hợp')}</div>}
      {sub === 'turn' && (
        <div className="blockmenu sub" role="menu">
          {types.map((t) => (
            <button key={t.id} role="menuitemradio" aria-checked={t.id === current} onClick={t.run}>
              <span className="mi">{t.icon}</span><span className="ml">{t.label}</span>{t.id === current && <span className="mh">✓</span>}
            </button>
          ))}
        </div>
      )}
      {sub === 'lang' && isCode && (
        <div className="sub langsub">
          <LanguagePicker
            value={(node?.attrs.language as string | null) ?? ''}
            onClose={() => setSub(null)}
            onPick={(id) => { editor.chain().focus().command(({ tr: t }) => { t.setNodeAttribute(pos, 'language', id || null); return true }).run(); onClose() }}
          />
        </div>
      )}
    </div>
  )
}
