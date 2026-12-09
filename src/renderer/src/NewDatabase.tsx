import { useState } from 'react'
import type { Column } from '../../main/databases'
import { DB_TEMPLATES } from '../../main/dbtools'
import { ColumnEditor } from './ColumnEditor'
import { tr } from './i18n'

/** Create-database dialog: name, template, columns and their types, display, or import a CSV file. */
export function NewDatabase({ onCreate, onCancel, onImported }: {
  onCreate: (name: string, cols: Column[], display: 'page' | 'inline') => Promise<void>
  onCancel: () => void
  onImported?: (path: string) => void
}) {
  const [name, setName] = useState('')
  const [tpl, setTpl] = useState(DB_TEMPLATES[1].id)
  const [display, setDisplay] = useState<'page' | 'inline'>('page')
  const [err, setErr] = useState('')
  const template = DB_TEMPLATES.find((t) => t.id === tpl)!

  const importCsv = async () => {
    if (!name.trim()) return setErr(tr('Hãy đặt tên cho database trước khi nhập CSV'))
    try {
      setErr('')
      const r = await window.api.importCsv(undefined, name.trim())
      if (r) onImported?.(r.path)
    } catch (e) { setErr((e as Error).message) }
  }

  return (
    <div className="doc newdb">
      <h1>{tr('Tạo database mới')}</h1>
      <div className="fields">
        <label className="wide"><span>{tr('Tên database')}</span>
          <input value={name} onChange={(e) => setName(e.target.value)} placeholder={tr('Ví dụ: Công việc')} autoFocus />
        </label>
        <label><span>{tr('Mẫu')}</span>
          <select aria-label={tr('Mẫu database')} value={tpl} onChange={(e) => setTpl(e.target.value)}>
            {DB_TEMPLATES.map((t) => <option key={t.id} value={t.id}>{tr(t.label)}</option>)}
          </select>
        </label>
        <label><span>{tr('Hiển thị')}</span>
          <select aria-label={tr('Kiểu hiển thị')} value={display} onChange={(e) => setDisplay(e.target.value as 'page' | 'inline')}>
            <option value="page">{tr('Trang riêng')}</option>
            <option value="inline">{tr('Inline trong trang')}</option>
          </select>
        </label>
      </div>
      <h2>{tr('Các cột')}</h2>
      <ColumnEditor
        key={tpl}
        initial={template.columns}
        saveLabel={tr('Tạo database')}
        onCancel={onCancel}
        onSave={async (cols) => {
          if (!name.trim()) return setErr(tr('Hãy đặt tên cho database'))
          try { setErr(''); await onCreate(name.trim(), cols, display) } catch (e) { setErr((e as Error).message) }
        }}
      />
      <section className="import">
        <button onClick={() => void importCsv()}>{tr('Hoặc nhập từ tệp CSV / Excel (.xlsx)…')}</button>
        <span className="status">{tr('Dòng đầu là tên cột; kiểu cột được đoán từ dữ liệu.')}</span>
      </section>
      {err && <p role="alert" className="status">{err}</p>}
    </div>
  )
}
