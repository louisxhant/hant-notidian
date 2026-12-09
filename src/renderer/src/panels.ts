import { useCallback, useState } from 'react'

const clamp = (v: number, min: number, max: number) => Math.min(max, Math.max(min, v))

/**
 * A side panel that can be hidden and dragged wider or narrower; both are remembered.
 * `side` says which edge the drag handle is on: 'right' for a left panel, 'left' for a right one.
 */
export function usePanel(key: string, def: number, min: number, max: number, side: 'left' | 'right') {
  const [open, setOpenState] = useState(() => localStorage.getItem(`${key}.open`) !== '0')
  const [width, setWidth] = useState(() => clamp(Number(localStorage.getItem(`${key}.w`)) || def, min, max))
  const setOpen = useCallback((v: boolean) => { setOpenState(v); localStorage.setItem(`${key}.open`, v ? '1' : '0') }, [key])
  const startDrag = useCallback((ev: React.PointerEvent) => {
    ev.preventDefault()
    const x0 = ev.clientX
    const w0 = width
    let last = w0
    const move = (e: PointerEvent) => { last = clamp(w0 + (side === 'right' ? e.clientX - x0 : x0 - e.clientX), min, max); setWidth(last) }
    const up = () => {
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', up)
      document.body.classList.remove('resizing')
      localStorage.setItem(`${key}.w`, String(last))
    }
    document.body.classList.add('resizing')
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', up)
  }, [key, width, min, max, side])
  /** Arrow keys on the focused handle resize too. */
  const onKey = useCallback((ev: React.KeyboardEvent) => {
    const step = ev.key === 'ArrowLeft' ? -16 : ev.key === 'ArrowRight' ? 16 : 0
    if (!step) return
    ev.preventDefault()
    const v = clamp(width + (side === 'right' ? step : -step), min, max)
    setWidth(v)
    localStorage.setItem(`${key}.w`, String(v))
  }, [key, width, min, max, side])
  const reset = useCallback(() => { setWidth(def); localStorage.setItem(`${key}.w`, String(def)) }, [key, def])
  return { open, setOpen, width, startDrag, onKey, reset, min, max }
}
