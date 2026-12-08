import { useEffect, useRef, useState } from 'react'
import { tr } from './i18n'

/**
 * window.prompt() does not exist in Electron, so text questions go through this in-app dialog.
 * `askText` resolves with the typed text, or null when the user cancels.
 */
interface Ask { message: string; initial: string; done: (v: string | null) => void }

let show: ((a: Ask) => void) | null = null

export function askText(message: string, initial = ''): Promise<string | null> {
  return new Promise((resolve) => {
    if (!show) return resolve(null)
    show({ message, initial, done: resolve })
  })
}

export function AskTextHost() {
  const [ask, setAsk] = useState<Ask | null>(null)
  const [value, setValue] = useState('')
  const input = useRef<HTMLInputElement>(null)

  useEffect(() => {
    show = (a) => { setAsk((prev) => { prev?.done(null); return a }); setValue(a.initial) } // a newer question cancels the pending one
    return () => { show = null }
  }, [])
  useEffect(() => { if (ask) input.current?.select() }, [ask])

  if (!ask) return null
  const finish = (v: string | null) => { ask.done(v); setAsk(null) }
  return (
    <div className="overlay ask" role="presentation" onMouseDown={(e) => { if (e.target === e.currentTarget) finish(null) }}>
      <form
        className="askbox"
        role="dialog"
        aria-modal="true"
        aria-label={ask.message}
        onSubmit={(e) => { e.preventDefault(); finish(value) }}
        onKeyDown={(e) => {
          e.stopPropagation() // keep app shortcuts (Ctrl+1..9 workspace switch…) from firing underneath
          if (e.key === 'Escape') finish(null)
          if (e.key === 'Tab') { // trap focus so the background cannot be reached while the question is open
            const items = Array.from(e.currentTarget.querySelectorAll<HTMLElement>('input, button'))
            const first = items[0]
            const last = items[items.length - 1]
            if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus() }
            else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus() }
          }
        }}
      >
        <label>
          {ask.message}
          <input ref={input} autoFocus value={value} onChange={(e) => setValue(e.target.value)} />
        </label>
        <div className="askbtns">
          <button type="button" onClick={() => finish(null)}>{tr('Huỷ')}</button>
          <button type="submit" className="primary">{tr('Đồng ý')}</button>
        </div>
      </form>
    </div>
  )
}
