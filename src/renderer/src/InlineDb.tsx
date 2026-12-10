import { useEffect, useState } from 'react'
import { newRowValues, useLiveDb } from './liveDb'
import { askText } from './AskText'
import { createRoot, type Root } from 'react-dom/client'
import { Extension } from '@tiptap/core'
import { Plugin, PluginKey } from '@tiptap/pm/state'
import { Decoration, DecorationSet } from '@tiptap/pm/view'
import type { Node as PMNode } from '@tiptap/pm/model'
import type { Column, Database } from '../../main/databases'
import { valueText, titleMaps, type RelationTitles } from '../../main/proptypes'
import { resolveFromPage } from '../../main/linkpaths'
import { filterRows, sortRowsBy, hiddenInList } from '../../main/dbquery'
import { tr } from './i18n'
import { onDbChange, withCell } from './dbEvents'
import { startQuery } from './dbstate'

const MAX_ROWS = 8
const MAX_COLS = 6

/** How a cell value reads in the compact table (with its column: lists, ids, times, relation titles…). */
export function cellText(v: unknown, col?: Column, titles?: RelationTitles): string {
  if (v === true) return '✓'
  if (v === false || v === undefined || v === null) return ''
  if (col) return valueText(col, v, { titles })
  return Array.isArray(v) ? v.join(', ') : String(v)
}

/** Database links the page holds on a line of their own ("▦ Name" link): [paragraph end position, href]. */
export function dbLinks(doc: PMNode): { pos: number; href: string }[] {
  const out: { pos: number; href: string }[] = []
  doc.forEach((node, offset) => {
    if (node.type.name !== 'paragraph' || node.childCount !== 1) return
    const t = node.firstChild!
    const link = t.isText ? t.marks.find((m) => m.type.name === 'link') : undefined
    if (link && t.text?.startsWith('▦ ')) out.push({ pos: offset + node.nodeSize, href: String(link.attrs['href'] ?? '') })
  })
  return out
}

export function InlineDb({ path, onOpen }: { path: string; onOpen: (path: string) => void }) {
  const [db, setDb] = useState<Database | null>(null)
  const [err, setErr] = useState('')
  const load = () => window.api.readDatabase(path).then((d) => { setDb(d); setErr('') }, (e) => setErr((e as Error).message))
  useEffect(() => { void load() }, [path])
  // a change made in the full view or a row page shows here at once
  useEffect(() => onDbChange((e) => {
    if (e.path !== path) return
    if (e.cell) { const c = e.cell; setDb((d) => (d ? { ...d, rows: withCell(d.rows, c.id, c.column, c.value) } : d)) }
    else void load()
  }), [path])
  useLiveDb(path, load)
  if (err) return <div className="inline-db status">⚠ {err}</div>
  if (!db) return <div className="inline-db status">…</div>
  if (db.schema.display !== 'inline') return null
  const cols = db.schema.columns.filter((c) => c.type !== 'button' && !hiddenInList(c)).slice(0, MAX_COLS)
  const titles = titleMaps(db.relations)
  // the table view's sorts and filters: what the user left it with, else the database's default
  const q = startQuery(path, 'table', db.schema)
  const rows = sortRowsBy(filterRows(db.rows, db.schema.columns, q.filters, undefined, titles), db.schema.columns, q.sorts)
  const shown = rows.slice(0, MAX_ROWS)
  const titleId = cols.find((c) => c.type === 'text')?.id
  return (
    <div className="inline-db" contentEditable={false}>
      <div className="inline-db-bar">
        <strong>▦ {db.schema.name}</strong>
        <span className="status">{rows.length !== db.rows.length ? tr('{shown} / {total} dòng', { shown: rows.length, total: db.rows.length }) : tr('{n} dòng', { n: db.rows.length })}</span>
        <button onClick={() => void load()}>{tr('Làm mới')}</button>
        <button onClick={() => void newRowValues(path, undefined, () => askText(tr('Tên task mới'))).then((v) => (v === null ? undefined : window.api.addRow(path, undefined, v).then(load)))}>{tr('+ Dòng')}</button>
        <button onClick={() => onOpen(path)}>{tr('Mở đầy đủ')}</button>
      </div>
      {rows.length === 0 ? <p className="status">{db.rows.length ? tr('Không có dòng nào khớp bộ lọc.') : tr('Chưa có dòng nào.')}</p> : (
        <table>
          <thead><tr>{cols.map((c) => <th key={c.id}>{c.name}</th>)}</tr></thead>
          <tbody>
            {shown.map((r) => <tr key={r.id}>{cols.map((c) => <td key={c.id}>{c.id === titleId && <span className={'rowicon' + (r.icon ? '' : ' none')} aria-hidden="true">{r.icon || '📄'}</span>}{cellText(r.values[c.id], c, titles)}</td>)}</tr>)}
          </tbody>
        </table>
      )}
      {rows.length > MAX_ROWS && <p className="status">{tr('… và {n} dòng nữa', { n: rows.length - MAX_ROWS })}</p>}
    </div>
  )
}

/** Shows a database "inline" under its link, without changing the Markdown: the page file still holds only the link. */
export function InlineDatabases(ctx: () => { pagePath: string; open: (path: string) => void }) {
  const key = new PluginKey('inlineDb')
  return Extension.create({
    name: 'inlineDb',
    addProseMirrorPlugins() {
      return [
        new Plugin({
          key,
          props: {
            decorations: (state) => {
              const decos = dbLinks(state.doc).flatMap(({ pos, href }) => {
                const path = resolveFromPage(ctx().pagePath, href)
                if (!path) return []
                const roots: Root[] = []
                return [Decoration.widget(pos, () => {
                  const el = document.createElement('div')
                  const root = createRoot(el)
                  roots.push(root)
                  root.render(<InlineDb path={path} onOpen={(p) => ctx().open(p)} />)
                  return el
                }, { key: `db:${path}`, side: 1, ignoreSelection: true, destroy: () => { setTimeout(() => roots.forEach((r) => r.unmount())) } })]
              })
              return DecorationSet.create(state.doc, decos)
            }
          }
        })
      ]
    }
  })
}
