import { useEffect, useRef, useState } from 'react'
import { tr } from './i18n'

/** What the app can ask of the open text file. */
export interface TextCtl {
  /** Save what is still unsaved (before switching, renaming or moving). Does nothing while paused. */
  flush(): Promise<void>
  /** Drop what is unsaved (the file is going to the trash). */
  discard(): void
  /** A rename or move of this file (or a folder above it) starts: typing is blocked and nothing is saved meanwhile. */
  pause(): void
  /** The rename or move ended (`to` null: it failed). Unsaved text follows the file to its new path. */
  moved(from: string, to: string | null): void
  /** The file changed on disk (sync): reload it when nothing is unsaved. */
  changed(): void
}

const CHANGED = 'CHANGED_ON_DISK'

/**
 * A text file that is not a page (.txt, .json, .csv…): edited as plain text, saved as written a moment after typing
 * stops. The Markdown editor is not used for these: it would rewrite their content. A save never overwrites a version
 * that changed on disk meanwhile (another machine through sync): the user picks which one to keep.
 */
export function TextFileView({ path, debounceMs, register, onOpenExternal }: {
  path: string
  debounceMs: number
  register: (ctl: TextCtl | null) => void
  onOpenExternal: () => void
}) {
  const [text, setText] = useState<string | null | undefined>(undefined) // undefined: loading, null: not text
  const [status, setStatus] = useState('')
  const [paused, setPaused] = useState(false)
  const [conflict, setConflict] = useState(false)
  // the path travels with the text: a remount for another file must not get it
  const pending = useRef<{ path: string; text: string } | null>(null)
  const base = useRef<number | undefined>(undefined) // mtime of the version on disk this text started from
  const hold = useRef(false)
  const timer = useRef<number | undefined>(undefined)
  const alive = useRef(true)
  const say = (s: string) => { if (alive.current) setStatus(s) }

  const save = async (force = false) => {
    window.clearTimeout(timer.current)
    const t = pending.current
    if (!t || hold.current) return
    pending.current = null
    try {
      base.current = await window.api.writeText(t.path, t.text, base.current, force)
      if (alive.current) setConflict(false)
      say(tr('Đã lưu vào ổ đĩa'))
    } catch (e) {
      const msg = (e as Error).message
      if (msg.includes(CHANGED) && !alive.current) {
        // closed while the file had changed on disk: nobody can choose now, so the text is kept beside it
        const dot = t.path.lastIndexOf('.') > t.path.lastIndexOf('/') ? t.path.lastIndexOf('.') : t.path.length
        try {
          const copy = await window.api.createFile(`${t.path.slice(0, dot)} (bản chưa lưu ${Date.now().toString(36)})${t.path.slice(dot)}`)
          await window.api.writeText(copy, t.text)
        } catch { /* nothing more can be done once the view is gone */ }
      } else if (msg.includes(CHANGED)) {
        // keep the text unsaved until the user chooses
        if (!pending.current) pending.current = t
        if (alive.current) setConflict(true)
        say(tr('Tệp đã được sửa ở nơi khác. Chọn giữ bản nào.'))
      } else say(tr('Lỗi lưu: {error}', { error: msg.replace(/^Error invoking remote method '[^']+': (?:Error: )?/, '') }))
    }
  }
  const saveRef = useRef(save)
  saveRef.current = save

  const load = async () => {
    try {
      const f = await window.api.readText(path)
      if (!alive.current) return
      base.current = f?.mtime
      setText(f ? f.text : null)
      setConflict(false)
    } catch (e) {
      if (!alive.current) return
      setText(null)
      setStatus((e as Error).message)
    }
  }
  const loadRef = useRef(load)
  loadRef.current = load

  useEffect(() => {
    alive.current = true
    void loadRef.current()
    const ctl: TextCtl = {
      flush: () => saveRef.current(),
      discard: () => { window.clearTimeout(timer.current); pending.current = null },
      pause: () => { hold.current = true; window.clearTimeout(timer.current); if (alive.current) setPaused(true) },
      moved: (from, to) => {
        const p = pending.current
        if (p && to && (p.path === from || p.path.startsWith(`${from}/`))) pending.current = { ...p, path: to + p.path.slice(from.length) }
        hold.current = false
        if (alive.current) setPaused(false)
      },
      changed: () => { if (!pending.current && !hold.current) void loadRef.current() }
    }
    register(ctl)
    // coming back to the window: pick up a version another app or machine wrote meanwhile
    const onFocus = () => ctl.changed()
    window.addEventListener('focus', onFocus)
    return () => { alive.current = false; window.removeEventListener('focus', onFocus); register(null); void saveRef.current() }
  }, [path]) // eslint-disable-line react-hooks/exhaustive-deps

  const edit = (value: string) => {
    setText(value)
    pending.current = { path, text: value }
    if (conflict) return // waits for the user's choice
    setStatus(tr('Đang soạn…'))
    window.clearTimeout(timer.current)
    timer.current = window.setTimeout(() => void saveRef.current(), debounceMs)
  }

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
        {conflict && <>
          <button onClick={() => void save(true)}>{tr('Giữ bản của tôi')}</button>
          <button onClick={() => { pending.current = null; void load() }}>{tr('Lấy bản trên đĩa')}</button>
        </>}
        <button onClick={onOpenExternal}>{tr('Mở bằng ứng dụng mặc định')}</button>
      </div>
      <textarea
        aria-label={tr('Nội dung tệp {name}', { name: path })}
        spellCheck={false}
        readOnly={paused}
        value={text}
        onChange={(e) => edit(e.target.value)}
        onKeyDown={(e) => {
          if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') { e.preventDefault(); void save() }
          if (e.key === 'Tab' && !e.shiftKey && !e.ctrlKey && !e.altKey && !paused) {
            // Tab indents instead of leaving the editor
            e.preventDefault()
            const el = e.currentTarget
            el.setRangeText('\t', el.selectionStart, el.selectionEnd, 'end')
            edit(el.value)
          }
        }}
      />
    </div>
  )
}
