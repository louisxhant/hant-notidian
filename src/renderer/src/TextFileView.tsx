import { useEffect, useRef, useState } from 'react'
import { tr } from './i18n'

/**
 * A text file that is not a page (.txt, .json, .csv…): edited as plain text, saved as written a moment after typing
 * stops. The Markdown editor is not used for these: it would rewrite their content.
 * `register` hands the app a function that saves what is still unsaved (before switching, renaming or moving).
 */
export function TextFileView({ path, debounceMs, register, onOpenExternal }: {
  path: string
  debounceMs: number
  register: (flush: (() => Promise<void>) | null) => void
  onOpenExternal: () => void
}) {
  const [text, setText] = useState<string | null | undefined>(undefined) // undefined: loading, null: not text
  const [status, setStatus] = useState('')
  const pending = useRef<{ path: string; text: string } | null>(null) // the path travels with the text: a remount for another file must not get it
  const timer = useRef<number | undefined>(undefined)

  const save = async () => {
    window.clearTimeout(timer.current)
    const t = pending.current
    if (!t) return
    pending.current = null
    try {
      await window.api.writeText(t.path, t.text)
      setStatus(tr('Đã lưu vào ổ đĩa'))
    } catch (e) {
      setStatus(tr('Lỗi lưu: {error}', { error: (e as Error).message }))
    }
  }
  const saveRef = useRef(save)
  saveRef.current = save

  useEffect(() => {
    let stale = false
    window.api.readText(path).then((t) => { if (!stale) setText(t) }, (e) => { if (!stale) { setText(null); setStatus((e as Error).message) } })
    const flush = () => saveRef.current()
    register(flush)
    return () => { stale = true; void flush(); register(null) }
  }, [path]) // eslint-disable-line react-hooks/exhaustive-deps

  if (text === undefined) return <div className="doc status">{tr('Đang mở…')}</div>
  if (text === null)
    return (
      <div className="doc">
        <h2 className="textfile-name">{path.split('/').pop()}</h2>
        <p className="status">{tr('Tệp này không phải văn bản hoặc quá lớn để sửa trong app.')} {status}</p>
        <button onClick={onOpenExternal}>{tr('Mở bằng ứng dụng mặc định')}</button>
      </div>
    )
  return (
    <div className="doc full textfile">
      <div className="pagebar">
        <span className="textfile-name" title={path}>{path}</span>
        <span className="status" role="status">{status}</span>
        <button onClick={onOpenExternal}>{tr('Mở bằng ứng dụng mặc định')}</button>
      </div>
      <textarea
        aria-label={tr('Nội dung tệp {name}', { name: path })}
        spellCheck={false}
        value={text}
        onChange={(e) => {
          setText(e.target.value)
          pending.current = { path, text: e.target.value }
          setStatus(tr('Đang soạn…'))
          window.clearTimeout(timer.current)
          timer.current = window.setTimeout(() => void saveRef.current(), debounceMs)
        }}
        onKeyDown={(e) => {
          if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') { e.preventDefault(); void save() }
          if (e.key === 'Tab' && !e.shiftKey && !e.ctrlKey && !e.altKey) {
            // Tab indents instead of leaving the editor
            e.preventDefault()
            const el = e.currentTarget
            el.setRangeText('\t', el.selectionStart, el.selectionEnd, 'end')
            setText(el.value); pending.current = { path, text: el.value }
            window.clearTimeout(timer.current)
            timer.current = window.setTimeout(() => void saveRef.current(), debounceMs)
          }
        }}
      />
    </div>
  )
}
