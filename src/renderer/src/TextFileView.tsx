import { useEffect, useRef, useState } from 'react'
import { tr } from './i18n'

/** What the app can ask of the open text file. */
export interface TextCtl {
  /** Save what is still unsaved (before switching, renaming or moving). Does nothing while paused. */
  flush(): Promise<void> // rejects when the save failed: the app then stays on the file
  /** Drop what is unsaved (the file is going to the trash). */
  discard(): void
  /** A rename or move of this file (or a folder above it) starts: typing is blocked and nothing is saved meanwhile. */
  pause(): void
  /** Like pause, but what is unsaved is saved first, where the file is now (rejects when that fails: nothing is held
   * then, so the move should not go ahead). Typing is blocked from the call on, so nothing is left unsaved. */
  freeze(): Promise<void>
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
  const [failed, setFailed] = useState(false) // the last save failed: retry, keep a copy, or drop the edit
  const [readOnly, setReadOnly] = useState<string | null>(null) // why the file is only shown, not edited
  // the path travels with the text: a remount for another file must not get it
  const pending = useRef<{ path: string; text: string } | null>(null)
  // where the file is now: a move or rename ends (moved) before the parent shows the new path, and text typed in
  // between belongs there, never at the old path
  const where = useRef(path)
  const base = useRef<number | undefined>(undefined) // mtime of the version on disk this text started from
  const hold = useRef(false)
  const frozen = useRef(false) // freeze: no typing (until the textarea re-renders read-only, a keystroke is ignored)
  const timer = useRef<number | undefined>(undefined)
  const alive = useRef(true)
  const say = (s: string) => { if (alive.current) setStatus(s) }

  const writes = useRef(0) // saves in flight
  const inflight = useRef<Promise<unknown> | null>(null) // the write running now: a flush waits for it
  const format = useRef<{ bom: boolean; crlf: boolean }>({ bom: false, crlf: false }) // written back as it was read
  const writeSeq = useRef(0) // bumps when a save starts: a reload begun before it must not land

  /** Keep text that can no longer be saved here (the view closed) next to the file, so it is not lost. */
  const keepCopy = async (t: { path: string; text: string }): Promise<string | null> => {
    const dot = t.path.lastIndexOf('.') > t.path.lastIndexOf('/') ? t.path.lastIndexOf('.') : t.path.length
    try {
      const copy = await window.api.createFile(`${t.path.slice(0, dot)} (bản chưa lưu ${Date.now().toString(36)})${t.path.slice(dot)}`)
      await window.api.writeText(copy, t.text, undefined, false, format.current)
      return copy
    } catch { return null /* nothing more can be done once the view is gone */ }
  }

  /** `strict`: a failure is thrown, so the app stays here instead of switching away from unsaved text. */
  const save = async (force = false, strict = false) => {
    window.clearTimeout(timer.current)
    // a write already running finishes first: only then is the file where the app (move, rename, trash) expects it
    while (inflight.current) await inflight.current.catch(() => undefined)
    const t = pending.current
    if (!t || hold.current) return
    pending.current = null
    writes.current++
    writeSeq.current++
    try {
      const run = window.api.writeText(t.path, t.text, base.current, force, format.current)
      inflight.current = run
      try { base.current = await run } finally { if (inflight.current === run) inflight.current = null }
      if (alive.current) { setConflict(false); setFailed(false) }
      say(tr('Đã lưu vào ổ đĩa'))
    } catch (e) {
      const msg = (e as Error).message
      if (!alive.current) return void (await keepCopy(t)) // closed: nobody can choose or retry now
      if (!pending.current) pending.current = t // still unsaved: kept for the next try or the user's choice
      if (msg.includes(CHANGED)) {
        setConflict(true)
        say(tr('Tệp đã được sửa ở nơi khác. Chọn giữ bản nào.'))
        // the app stays until the user chooses (switching workspace now could send the text to the wrong one)
        if (strict) throw new Error(tr('Tệp đã được sửa ở nơi khác. Chọn giữ bản nào.'))
        return
      }
      say(tr('Lỗi lưu: {error}', { error: msg.replace(/^Error invoking remote method '[^']+': (?:Error: )?/, '') }))
      setFailed(true) // the buttons let the user out even when the error does not go away (deleted, read-only…)
      if (strict) throw e
    } finally {
      writes.current--
    }
  }
  const saveRef = useRef(save)
  saveRef.current = save

  const load = async (initial = false) => {
    const seq = writeSeq.current
    try {
      const r = await window.api.readText(where.current, initial ? null : base.current ?? null)
      if (!alive.current) return
      // a save started meanwhile, or typing did: what was read is older than the text shown
      if (!initial && (writes.current > 0 || writeSeq.current !== seq || pending.current)) return
      if (r && 'unchanged' in r) return // as it was on disk: the text was not sent again
      const f = r
      base.current = f?.mtime
      if (f) format.current = { bom: f.bom, crlf: f.crlf }
      setReadOnly(f?.readOnly ?? null)
      setText(f ? f.text : null)
      setConflict(false)
    } catch (e) {
      if (!alive.current) return
      // a look in the background (poll, focus, sync) that fails for a moment (connection, file busy) keeps the editor
      if (!initial) { setStatus((e as Error).message); return }
      setText(null)
      setStatus((e as Error).message)
    }
  }
  const loadRef = useRef(load)
  loadRef.current = load

  useEffect(() => {
    where.current = path
    alive.current = true
    void loadRef.current(true)
    const ctl: TextCtl = {
      flush: () => saveRef.current(false, true),
      discard: () => { window.clearTimeout(timer.current); pending.current = null },
      pause: () => { hold.current = true; window.clearTimeout(timer.current); if (alive.current) setPaused(true) },
      freeze: async () => {
        frozen.current = true
        if (alive.current) setPaused(true)
        try { await saveRef.current(false, true) } catch (e) { frozen.current = false; if (alive.current) setPaused(false); throw e }
        hold.current = true
      },
      moved: (from, to) => {
        const p = pending.current
        if (p && to && (p.path === from || p.path.startsWith(`${from}/`))) pending.current = { ...p, path: to + p.path.slice(from.length) }
        const w = where.current
        if (to && (w === from || w.startsWith(`${from}/`))) where.current = to + w.slice(from.length)
        hold.current = false
        frozen.current = false
        if (alive.current) setPaused(false)
      },
      changed: () => { if (!pending.current && !hold.current && writes.current === 0) void loadRef.current() }
    }
    register(ctl)
    // coming back to the window: pick up a version another app or machine wrote meanwhile
    const onFocus = () => ctl.changed()
    window.addEventListener('focus', onFocus)
    // the sync watcher reports pages only: a text file changed by another machine is picked up by a look every few seconds
    const poll = window.setInterval(() => { if (!document.hidden) ctl.changed() }, 5000)
    return () => { alive.current = false; window.clearInterval(poll); window.removeEventListener('focus', onFocus); register(null); void saveRef.current() }
  }, [path]) // eslint-disable-line react-hooks/exhaustive-deps

  const edit = (value: string) => {
    if (readOnly || frozen.current) return
    setText(value)
    pending.current = { path: where.current, text: value }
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
        <span className="status" role="status">{readOnly ? tr(readOnly) : status}</span>
        {conflict && <>
          <button onClick={() => void save(true)}>{tr('Giữ bản của tôi')}</button>
          <button onClick={() => { pending.current = null; void load(true) }}>{tr('Lấy bản trên đĩa')}</button>
        </>}
        {failed && !conflict && <>
          <button onClick={() => void save()}>{tr('Thử lại')}</button>
          <button onClick={() => void (async () => {
            const t = pending.current
            if (!t) return
            const copy = await keepCopy(t)
            if (!copy) return setStatus(tr('Không lưu được bản sao.'))
            pending.current = null
            setFailed(false)
            setStatus(tr('Đã lưu thành bản sao: {path}', { path: copy }))
          })()}>{tr('Lưu thành bản sao')}</button>
          <button onClick={() => { window.clearTimeout(timer.current); pending.current = null; setFailed(false); void load(true) }}>{tr('Bỏ thay đổi')}</button>
        </>}
        <button onClick={onOpenExternal}>{tr('Mở bằng ứng dụng mặc định')}</button>
      </div>
      <textarea
        aria-label={tr('Nội dung tệp {name}', { name: path })}
        spellCheck={false}
        readOnly={paused || !!readOnly}
        value={text}
        onChange={(e) => edit(e.target.value)}
        onKeyDown={(e) => {
          if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') { e.preventDefault(); void save() }
          if (e.key === 'Tab' && !e.shiftKey && !e.ctrlKey && !e.altKey && !paused && !readOnly) {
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
