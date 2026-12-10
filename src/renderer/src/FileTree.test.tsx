// @vitest-environment jsdom
import { describe, it, expect, afterEach, vi } from 'vitest'
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { FileTree, canDrop, canCopy, homeOf, type FileNode } from './FileTree'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const tree: FileNode[] = [
  { name: 'Dự án', path: 'Dự án', isDir: true, children: [
    { name: 'Con', path: 'Dự án/Con', isDir: true, children: [{ name: 'a.txt', path: 'Dự án/Con/a.txt', isDir: false, kind: 'text' }] },
    { name: 'b', path: 'Dự án/b.md', isDir: false, kind: 'page' }
  ] },
  { name: 'index', path: 'index.md', isDir: false, kind: 'page' }
]

let root: Root | null = null
afterEach(() => { act(() => root?.unmount()); root = null; document.body.innerHTML = '' })

function render(onMove: (from: string, to: string) => void, onCopy: (from: string, to: string) => void = () => undefined) {
  const el = document.createElement('div')
  document.body.appendChild(el)
  root = createRoot(el)
  act(() => root!.render(<FileTree nodes={tree} active={null} openDirs={new Set(['Dự án', 'Dự án/Con'])} onToggle={() => undefined} onOpen={() => undefined} onMenu={() => undefined} onMove={onMove} onCopy={onCopy} />))
  return el
}
const row = (el: HTMLElement, text: string) => [...el.querySelectorAll<HTMLElement>('.node')].find((n) => n.textContent?.includes(text))!
function drag(type: string, target: HTMLElement, ctrlKey = false) {
  const ev = new Event(type, { bubbles: true, cancelable: true })
  Object.defineProperty(ev, 'ctrlKey', { value: ctrlKey })
  Object.defineProperty(ev, 'dataTransfer', { value: { setData() {}, getData: () => '', dropEffect: '', effectAllowed: '' } })
  act(() => { target.dispatchEvent(ev) })
  return ev
}

describe('folder tree', () => {
  it('refuses a folder into itself or its subfolders, and a move to where it already is', () => {
    expect(canDrop('Dự án', 'Dự án')).toBe(false)
    expect(canDrop('Dự án', 'Dự án/Con')).toBe(false)
    expect(canDrop('Dự án/Con', 'Dự án')).toBe(false)
    expect(canDrop('Dự án/Con', '')).toBe(true)
    expect(canDrop('Dự án/b.md', 'Dự án/Con')).toBe(true)
    expect(canDrop('Dự án2', 'Dự án')).toBe(true) // a name that only starts the same is not inside
  })
  it('opens on a root index.md only', () => {
    expect(homeOf(tree)).toBe('index.md')
    expect(homeOf(tree[0].children!)).toBeNull()
  })
  it('a refused drop is not passed on to a folder above, which would accept it', () => {
    const onMove = vi.fn()
    const el = render(onMove)
    // folder dropped on itself: Con refuses, and neither Dự án nor the root may take it instead
    drag('dragstart', row(el, 'Con'))
    const over = drag('dragover', row(el, 'Con'))
    expect(over.defaultPrevented).toBe(false)
    drag('drop', row(el, 'Con'))
    // a file dropped in its own folder stays where it is
    drag('dragstart', row(el, 'a.txt'))
    drag('drop', row(el, 'a.txt'))
    expect(onMove).not.toHaveBeenCalled()
  })
  it('a drop on a file row goes to the folder holding it', () => {
    const onMove = vi.fn()
    const el = render(onMove)
    drag('dragstart', row(el, 'index'))
    drag('drop', row(el, 'a.txt'))
    expect(onMove).toHaveBeenCalledWith('index.md', 'Dự án/Con')
  })
  it('copies with Ctrl held, also into its own folder (a duplicate), never into itself', () => {
    const onMove = vi.fn()
    const onCopy = vi.fn()
    const el = render(onMove, onCopy)
    drag('dragstart', row(el, 'a.txt'))
    expect(drag('dragover', row(el, 'a.txt'), true).defaultPrevented).toBe(true)
    drag('drop', row(el, 'a.txt'), true)
    expect(onCopy).toHaveBeenCalledWith('Dự án/Con/a.txt', 'Dự án/Con')
    expect(onMove).not.toHaveBeenCalled()
    expect(canCopy('Dự án', 'Dự án/Con')).toBe(false)
    expect(canCopy('Dự án/b.md', 'Dự án')).toBe(true)
  })
  it('moves into the folder it is dropped on', () => {
    const onMove = vi.fn()
    const el = render(onMove)
    drag('dragstart', row(el, 'index'))
    expect(drag('dragover', row(el, 'Con')).defaultPrevented).toBe(true)
    drag('drop', row(el, 'Con'))
    expect(onMove).toHaveBeenCalledWith('index.md', 'Dự án/Con')
  })
})
