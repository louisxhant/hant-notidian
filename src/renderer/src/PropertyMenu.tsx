import { useEffect, useState } from 'react'
import type { Column, ColumnType } from '../../main/databases'
import { newColumnId, hiddenInList, hiddenInPage, setHidden } from '../../main/dbquery'
import { ContextMenu, type MenuItem } from './ContextMenu'
import { IconPicker } from './IconPicker'
import { ColumnEditor, TYPE_GLYPHS, typeLabel, typeGroups, retype } from './ColumnEditor'
import { askText } from './AskText'
import { tr } from './i18n'

/** What a property shows before its name: its own icon, else the glyph of its type. */
export const propIcon = (c: Column) => c.icon || TYPE_GLYPHS[c.type]

type Mode = 'menu' | 'icon' | 'edit' | 'busy' | 'done'

/**
 * Notion's property menu (right-click a column header, or click a property name in a row page):
 * rename, edit, icon, hide, duplicate, delete. Every change saves the database schema.
 */
export function PropertyMenu({ x, y, col, columns, path, onChanged, onError, onClose, where = 'list' }: {
  /** Opened from the table (list) or from a row page: that place's hide / show comes first. */
  where?: 'list' | 'page'
  x: number
  y: number
  col: Column
  columns: Column[]
  path: string
  onChanged: () => void | Promise<void>
  onError: (msg: string) => void
  onClose: () => void
}) {
  const [mode, setMode] = useState<Mode>('menu')
  const [menuOpen, setMenuOpen] = useState(true)
  useEffect(() => { if ((!menuOpen && mode === 'menu') || mode === 'done') onClose() }, [menuOpen, mode, onClose])

  const save = async (cols: Column[]) => {
    try {
      await window.api.updateSchema(path, cols)
      await onChanged()
    } catch (e) {
      onError((e as Error).message.replace(/^Error invoking remote method '[^']+': (?:Error: )?/, ''))
    }
  }
  const patch = (p: Partial<Column>) => save(columns.map((c) => (c.id === col.id ? { ...c, ...p } : c)))
  const run = (fn: () => Promise<unknown>) => { setMode('busy'); void fn().finally(() => setMode('done')) }
  // hiding in the table and in the row page are two separate settings
  const toggle = (place: 'list' | 'page') => () => run(() => save(columns.map((c) => (c.id === col.id ? setHidden(c, place, !(place === 'list' ? hiddenInList(c) : hiddenInPage(c))) : c))))
  const listItem: MenuItem = { label: hiddenInList(col) ? tr('Hiện trên danh sách') : tr('Ẩn trên danh sách'), onClick: toggle('list') }
  const pageItem: MenuItem = { label: hiddenInPage(col) ? tr('Hiện trong trang chi tiết') : tr('Ẩn trong trang chi tiết'), onClick: toggle('page') }
  const hideItems = (first: 'list' | 'page'): MenuItem[] => (first === 'list' ? [{ ...listItem, separator: true }, pageItem] : [{ ...pageItem, separator: true }, listItem])

  const items: MenuItem[] = [
    { label: tr('Đổi tên…'), onClick: () => run(async () => { const n = (await askText(tr('Tên thuộc tính'), col.name))?.trim(); if (n && n !== col.name) await patch({ name: n }) }) },
    { label: tr('Sửa thuộc tính…'), onClick: () => setMode('edit') },
    { label: tr('Đổi icon…'), onClick: () => setMode('icon') },
    ...hideItems(where),
    {
      label: tr('Nhân bản thuộc tính'),
      onClick: () => run(async () => {
        const name = tr('{name} (bản sao)', { name: col.name })
        const copy: Column = { ...structuredClone(col), id: newColumnId(name, columns.map((c) => c.id)), name, hidden: undefined, hiddenInPage: undefined }
        const i = columns.findIndex((c) => c.id === col.id)
        await save([...columns.slice(0, i + 1), copy, ...columns.slice(i + 1)])
      })
    },
    {
      label: tr('Xoá thuộc tính'),
      danger: true,
      onClick: () => run(async () => {
        if (columns.length <= 1) return onError(tr('Database cần ít nhất một thuộc tính'))
        if (!window.confirm(tr('Xoá thuộc tính “{name}”? Giá trị đã nhập vẫn nằm trong file của từng dòng.', { name: col.name }))) return
        await save(columns.filter((c) => c.id !== col.id))
      })
    }
  ]

  return (
    <>
      {mode === 'menu' && menuOpen && <ContextMenu x={x} y={y} items={items} onClose={() => setMenuOpen(false)} />}
      {mode === 'icon' && (
        <IconPicker x={x} y={y} current={col.icon} onClose={() => setMode('done')} onPick={(icon) => run(() => patch({ icon: icon || undefined }))} />
      )}
      {mode === 'edit' && (
        <div className="overlay" role="dialog" aria-modal="true" aria-label={tr('Sửa thuộc tính')} onMouseDown={(e) => { if (e.target === e.currentTarget) setMode('done') }}>
          <div className="history propedit">
            <ColumnEditor initial={columns} focus={col.id} saveLabel={tr('Lưu')} onCancel={() => setMode('done')} onSave={(cols) => run(() => save(cols))} />
          </div>
        </div>
      )}
    </>
  )
}

/** "+ Add a property": pick a type, the column is created with the type's name and can be renamed after. */
export function AddPropertyMenu({ x, y, columns, path, onAdded, onError, onClose }: {
  x: number
  y: number
  columns: Column[]
  path: string
  onAdded: (col: Column) => void | Promise<void>
  onError: (msg: string) => void
  onClose: () => void
}) {
  const add = async (type: ColumnType) => {
    const name = (() => {
      const base = typeLabel(type)
      let n = base
      for (let i = 2; columns.some((c) => c.name.toLowerCase() === n.toLowerCase()); i++) n = `${base} ${i}`
      return n
    })()
    const col = retype({ id: newColumnId(name, columns.map((c) => c.id)), name, type: 'text' }, type)
    try {
      await window.api.updateSchema(path, [...columns, col])
      await onAdded(col)
    } catch (e) {
      onError((e as Error).message.replace(/^Error invoking remote method '[^']+': (?:Error: )?/, ''))
    }
  }
  const items: MenuItem[] = typeGroups().flatMap(([, types], g) =>
    types.map((t, i) => ({ label: `${TYPE_GLYPHS[t]}  ${typeLabel(t)}`, separator: g > 0 && i === 0, onClick: () => void add(t) })))
  return <ContextMenu x={x} y={y} items={items} onClose={onClose} />
}
