import { useEffect, useRef, useState } from 'react'
import type { FileNode } from '../../main/files'
import { tr } from './i18n'
import { FileIcon } from './fileIcon'

export type { FileNode }
export type Target = { kind: 'page' | 'folder' | 'db' | 'file'; path: string; name: string; icon?: string; text?: boolean }

/** A workspace path dragged from the tree (the editor reads it to insert a link). */
export const MIME = 'application/x-notidian-path'
const parentOf = (p: string) => (p.includes('/') ? p.slice(0, p.lastIndexOf('/')) : '')

/** May `from` be dropped into folder `dir` ('' = workspace root)? Not into itself, a subfolder of it, or where it already is. */
export function canDrop(from: string, dir: string): boolean {
  if (!from) return false
  if (dir === from || dir.startsWith(`${from}/`)) return false
  return parentOf(from) !== dir
}

/** May `from` be copied into folder `dir`? Anywhere but into itself or a subfolder of it (its own folder makes a duplicate). */
export function canCopy(from: string, dir: string): boolean {
  return !!from && dir !== from && !dir.startsWith(`${from}/`)
}

/** The page a workspace opens on: `index.md` at its root, if there is one. */
export const homeOf = (nodes: FileNode[]): string | null => nodes.find((n) => !n.isDir && n.path === 'index.md')?.path ?? null

export function targetOf(n: FileNode): Target {
  if (n.isDir) return { kind: 'folder', path: n.path, name: n.name }
  if (n.kind === 'page') return { kind: 'page', path: n.path, name: n.name, icon: n.icon }
  return { kind: 'file', path: n.path, name: n.name, text: n.kind === 'text' }
}


interface Props {
  nodes: FileNode[]
  active: string | null
  openDirs: Set<string>
  onToggle: (dir: string, open?: boolean) => void
  onOpen: (n: FileNode) => void
  onMenu: (e: React.MouseEvent, t: Target | null) => void
  onMove: (from: string, toDir: string) => void
  /** Ctrl (⌘ on a Mac) held when dropping: copy instead of move. */
  onCopy: (from: string, toDir: string) => void
  /** An item to point out (a page's link was revealed here): scrolled to and highlighted for a moment. */
  flash?: string | null
}

/**
 * The "Thư mục" section: every folder and file of the workspace. Folders start collapsed; drag a file or folder onto
 * a folder (or the section title, for the workspace root) to move it, holding Ctrl to copy it; drag it into a page
 * to link it there; right-click for the usual actions.
 */
export function FileTree(p: Props) {
  const dragging = useRef<string | null>(null)
  const [over, setOver] = useState<string | null>(null) // folder ('' = root) a drag hovers
  const hoverTimer = useRef<number | undefined>(undefined)
  const box = useRef<HTMLDivElement>(null)
  // the revealed item may only appear once its folders are loaded: look again when the tree changes
  useEffect(() => {
    if (!p.flash) return
    const el = [...(box.current?.querySelectorAll<HTMLElement>('[data-path]') ?? [])].find((n) => n.dataset['path'] === p.flash)
    el?.scrollIntoView({ block: 'nearest' })
  }, [p.flash, p.nodes])
  const flashCls = (path: string) => (path === p.flash ? ' flash' : '')

  const dropProps = (dir: string) => ({
    onDragOver: (e: React.DragEvent) => {
      const from = dragging.current
      if (!from) return // not one of ours (files from the desktop…)
      // the innermost folder decides: a refused drop must not fall through to a folder above, which would accept it
      e.stopPropagation()
      const copy = e.ctrlKey || e.metaKey
      if (!(copy ? canCopy(from, dir) : canDrop(from, dir))) {
        e.dataTransfer.dropEffect = 'none'
        if (over !== null) { setOver(null); window.clearTimeout(hoverTimer.current) }
        return
      }
      e.preventDefault()
      e.dataTransfer.dropEffect = copy ? 'copy' : 'move'
      if (over !== dir) {
        setOver(dir)
        window.clearTimeout(hoverTimer.current)
        // hovering a closed folder for a moment opens it, so a deeper folder can be reached
        if (dir && !p.openDirs.has(dir)) hoverTimer.current = window.setTimeout(() => p.onToggle(dir, true), 700)
      }
    },
    onDragLeave: (e: React.DragEvent) => {
      if (e.currentTarget.contains(e.relatedTarget as Node | null)) return
      if (over === dir) { setOver(null); window.clearTimeout(hoverTimer.current) }
    },
    onDrop: (e: React.DragEvent) => {
      const from = dragging.current ?? e.dataTransfer.getData(MIME)
      if (!from) return
      e.preventDefault()
      e.stopPropagation() // handled (or refused) here, never by a folder above
      setOver(null)
      window.clearTimeout(hoverTimer.current)
      dragging.current = null
      if (e.ctrlKey || e.metaKey) { if (canCopy(from, dir)) p.onCopy(from, dir) }
      else if (canDrop(from, dir)) p.onMove(from, dir)
    }
  })
  const dragProps = (path: string) => ({
    draggable: true,
    onDragStart: (e: React.DragEvent) => {
      dragging.current = path
      // move or copy in the tree, a link when dropped in a page
      e.dataTransfer.effectAllowed = 'all'
      e.dataTransfer.setData(MIME, path)
    },
    onDragEnd: () => { dragging.current = null; setOver(null); window.clearTimeout(hoverTimer.current) }
  })

  const rows = (nodes: FileNode[]): React.ReactNode =>
    nodes.map((n) => {
      if (n.isDir) {
        const open = p.openDirs.has(n.path)
        return (
          <div key={n.path} role="treeitem" aria-expanded={open} aria-selected={false} {...dropProps(n.path)} className={over === n.path ? 'dropover' : undefined}>
            <button className={'node dir' + flashCls(n.path)} title={n.path} data-path={n.path} {...dragProps(n.path)} onClick={() => p.onToggle(n.path)}
              onContextMenu={(e) => p.onMenu(e, targetOf(n))}>
              <span className="caret" aria-hidden="true">{open ? '▾' : '▸'}</span>
              <span className="nodeicon" aria-hidden="true">{open ? '📂' : '📁'}</span>{n.name}
            </button>
            {open && <div role="group" className="treekids">{n.children === undefined ? <div className="treeempty">…</div> : n.children.length ? rows(n.children) : <div className="treeempty">{tr('(trống)')}</div>}</div>}
          </div>
        )
      }
      return (
        <button key={n.path} role="treeitem" aria-selected={n.path === p.active} title={n.path} data-path={n.path}
          className={'node file' + (n.path === p.active ? ' active' : '') + flashCls(n.path)} {...dragProps(n.path)}
          onClick={() => p.onOpen(n)} onContextMenu={(e) => p.onMenu(e, targetOf(n))}>
          <span className="nodeicon" aria-hidden="true">{n.kind === 'page' ? (n.icon ?? '📄') : <FileIcon name={n.name} />}</span>{n.name}
          {n.cloudOnly && <span className="cloudmark" title={tr('Chỉ có trên đám mây (OneDrive): mở để tải về')}>☁</span>}
        </button>
      )
    })

  return (
    <div className="filetree" ref={box}>
      <div className={'ws sectiontitle' + (over === '' ? ' dropover' : '')} {...dropProps('')} title={tr('Thả vào đây để chuyển ra thư mục gốc')}
        onContextMenu={(e) => p.onMenu(e, null)}>{tr('Thư mục')}</div>
      <div role="tree" aria-label={tr('Thư mục')} {...dropProps('')}>
        {rows(p.nodes)}
      </div>
    </div>
  )
}
