import { useEffect, useRef, useState } from 'react'
import { NodeViewContent, NodeViewWrapper, ReactNodeViewRenderer, type ReactNodeViewProps } from '@tiptap/react'
import CodeBlockLowlight from '@tiptap/extension-code-block-lowlight'
import { createLowlight, common } from 'lowlight'
import { tr } from './i18n'

export const lowlight = createLowlight(common)

/** Languages offered in the picker: id stored in Markdown (```id) and the name shown. '' = plain text. */
export const LANGUAGES: [string, string][] = [
  ['', 'Plain Text'], ['arduino', 'Arduino'], ['bash', 'Bash'], ['c', 'C'], ['cpp', 'C++'], ['csharp', 'C#'], ['css', 'CSS'],
  ['diff', 'Diff'], ['go', 'Go'], ['graphql', 'GraphQL'], ['ini', 'INI / TOML'], ['java', 'Java'], ['javascript', 'JavaScript'],
  ['json', 'JSON'], ['kotlin', 'Kotlin'], ['less', 'Less'], ['lua', 'Lua'], ['makefile', 'Makefile'], ['markdown', 'Markdown'],
  ['objectivec', 'Objective-C'], ['perl', 'Perl'], ['php', 'PHP'], ['powershell', 'PowerShell'], ['python', 'Python'], ['r', 'R'],
  ['ruby', 'Ruby'], ['rust', 'Rust'], ['scss', 'SCSS'], ['shell', 'Shell'], ['sql', 'SQL'], ['swift', 'Swift'],
  ['typescript', 'TypeScript'], ['vbnet', 'VB.NET'], ['wasm', 'WebAssembly'], ['xml', 'HTML / XML'], ['yaml', 'YAML']
]
const ALIASES: Record<string, string> = { js: 'javascript', ts: 'typescript', py: 'python', sh: 'bash', html: 'xml', ps1: 'powershell', yml: 'yaml', 'c++': 'cpp', cs: 'csharp', md: 'markdown', toml: 'ini' }

/** Name to show for a stored language id (unknown ids are shown as written). */
export function languageName(id: string | null | undefined): string {
  const v = (id ?? '').toLowerCase()
  const k = ALIASES[v] ?? v
  return LANGUAGES.find(([l]) => l === k)?.[1] ?? (id || 'Plain Text')
}

/** Searchable language list, like Notion's: type to filter, Enter picks, Escape closes. */
export function LanguagePicker({ value, onPick, onClose }: { value: string; onPick: (id: string) => void; onClose: () => void }) {
  const [q, setQ] = useState('')
  const [sel, setSel] = useState(0)
  const box = useRef<HTMLDivElement>(null)
  const list = LANGUAGES.filter(([id, name]) => !q || name.toLowerCase().includes(q.toLowerCase()) || id.includes(q.toLowerCase()))
  useEffect(() => {
    const away = (e: MouseEvent) => { if (!box.current?.contains(e.target as Node)) onClose() }
    document.addEventListener('mousedown', away)
    return () => document.removeEventListener('mousedown', away)
  }, [onClose])
  useEffect(() => { box.current?.querySelector('.sel')?.scrollIntoView({ block: 'nearest' }) }, [sel])
  return (
    <div ref={box} className="langpicker" contentEditable={false} onMouseDown={(e) => e.stopPropagation()}>
      <input
        autoFocus
        placeholder={tr('Tìm ngôn ngữ…')}
        aria-label={tr('Tìm ngôn ngữ…')}
        value={q}
        onChange={(e) => { setQ(e.target.value); setSel(0) }}
        onKeyDown={(e) => {
          e.stopPropagation()
          if (e.key === 'ArrowDown') { e.preventDefault(); setSel((s) => Math.min(s + 1, list.length - 1)) }
          else if (e.key === 'ArrowUp') { e.preventDefault(); setSel((s) => Math.max(s - 1, 0)) }
          else if (e.key === 'Enter') { e.preventDefault(); if (list[sel]) onPick(list[sel][0]) }
          else if (e.key === 'Escape') { e.preventDefault(); onClose() }
        }}
      />
      <div className="langlist" role="listbox">
        {list.map(([id, name], i) => (
          <button key={id || 'plain'} role="option" aria-selected={id === value} className={i === sel ? 'sel' : ''} onMouseEnter={() => setSel(i)} onClick={() => onPick(id)}>
            <span>{name}</span>{id === value && <span className="check">✓</span>}
          </button>
        ))}
        {!list.length && <div className="status" style={{ padding: 8 }}>{tr('Không có lệnh phù hợp')}</div>}
      </div>
    </div>
  )
}

function CodeBlockView({ node, updateAttributes, editor }: ReactNodeViewProps) {
  const [picking, setPicking] = useState(false)
  const [copied, setCopied] = useState(false)
  const [wrap, setWrap] = useState(false)
  const lang = (node.attrs.language as string | null) ?? ''
  const copy = async () => {
    try { await navigator.clipboard.writeText(node.textContent); setCopied(true); window.setTimeout(() => setCopied(false), 1500) } catch { /* clipboard refused */ }
  }
  return (
    <NodeViewWrapper className={`codeblock${wrap ? ' wrap' : ''}`}>
      <div className="codebar" contentEditable={false}>
        {editor.isEditable
          ? <button className="ghost lang" aria-label={tr('Ngôn ngữ khối code')} onClick={() => setPicking((p) => !p)}>{languageName(lang)} <span aria-hidden="true">▾</span></button>
          : <span className="lang">{languageName(lang)}</span>}
        <span className="grow" />
        <button className={`ghost${wrap ? ' on' : ''}`} aria-pressed={wrap} title={tr('Xuống dòng')} aria-label={tr('Xuống dòng')} onClick={() => setWrap((w) => !w)}>↵</button>
        <button className="ghost" title={tr('Sao chép khối code')} aria-label={tr('Sao chép khối code')} onClick={() => void copy()}>{copied ? `✓ ${tr('Đã chép')}` : `⧉ ${tr('Sao chép')}`}</button>
        {picking && <LanguagePicker value={ALIASES[lang] ?? lang} onClose={() => setPicking(false)} onPick={(id) => { updateAttributes({ language: id || null }); setPicking(false); editor.commands.focus() }} />}
      </div>
      <pre><NodeViewContent<'code'> as="code" className={lang ? `language-${lang}` : undefined} /></pre>
    </NodeViewWrapper>
  )
}

/** Code block with colour highlighting, a language picker and a copy button. */
export const CodeBlock = CodeBlockLowlight.extend({
  addNodeView() { return ReactNodeViewRenderer(CodeBlockView) }
}).configure({ lowlight, defaultLanguage: null })
