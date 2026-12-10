import { useEffect, useRef, type ReactNode, type RefObject } from 'react'

/** True when `t` is inside an element matching `selector` (text nodes count as their parent). */
export function within(t: Node, selector: string): boolean {
  const el = t instanceof Element ? t : t.parentElement
  return !!el?.closest(selector)
}

/**
 * Close a small popup on a click outside it or on Escape. `ignore` is what may be clicked without closing
 * (the button that toggles the popup, so its own click toggles it shut instead of reopening it).
 * Nothing typed is lost: the popups save each change as it is made, and a field being edited loses focus
 * (and saves on blur) before the popup goes away.
 */
export function useDismiss(ref: RefObject<HTMLElement | null>, onClose: () => void, ignore?: (target: Node) => boolean): void {
  const close = useRef(onClose)
  close.current = onClose
  const skip = useRef(ignore)
  skip.current = ignore
  useEffect(() => {
    const down = (e: MouseEvent) => {
      const t = e.target as Node
      if (ref.current?.contains(t) || skip.current?.(t)) return
      // a popup opened from this one (a menu, a dropdown) is drawn elsewhere in the page
      if (t instanceof Element && t.closest('.ctxmenu, .optpop, .iconpicker, .overlay')) return
      close.current()
    }
    const key = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented) return
      // Escape inside a dropdown opened from this popup closes only that dropdown
      if (e.target instanceof Element && e.target.closest('.optpop, .ctxmenu, .iconpicker, .overlay')) return
      e.preventDefault()
      close.current()
    }
    document.addEventListener('mousedown', down)
    document.addEventListener('keydown', key)
    return () => { document.removeEventListener('mousedown', down); document.removeEventListener('keydown', key) }
  }, [ref])
}

/**
 * A `.popover` under its button. Clicks inside the popover's wrapper (the toggle button and the popover)
 * keep it open; anything else, or Escape, closes it.
 */
export function Popover({ onClose, label, role = 'dialog', className = '', children }: { onClose: () => void; label: string; role?: string; className?: string; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null)
  useDismiss(ref, onClose, (t) => !!ref.current?.parentElement?.contains(t))
  return <div ref={ref} className={'popover ' + className} role={role} aria-label={label}>{children}</div>
}
