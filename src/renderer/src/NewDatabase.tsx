import { useState } from 'react'
import type { Column } from '../../main/databases'
import { DB_TEMPLATES } from '../../main/dbtools'
import { ColumnEditor } from './ColumnEditor'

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
    if (!name.trim()) return setErr('Hãy đặt tên cho database trước khi nhập CSV')
    try {
      setErr('')
      const r = await window.api.importCsv(undefined, name.trim())
      if (r) onImported?.(r.path)
    } catch (e) { setErr((e as Error).message) }
  }

  return (
    <div className="doc newdb">
      <h1>Tạo database mới</h1>
      <label>Tên database{' '}
        <input value={name} onChange={(e) => setName(e.target.value)} placeholder="Ví dụ: Công việc" autoFocus />
      </label>
      <label>Mẫu{' '}
        <select aria-label="Mẫu database" value={tpl} onChange={(e) => setTpl(e.target.value)}>
          {DB_TEMPLATES.map((t) => <option key={t.id} value={t.id}>{t.label}</option>)}
        </select>
      </label>
      <label>Hiển thị{' '}
        <select aria-label="Kiểu hiển thị" value={display} onChange={(e) => setDisplay(e.target.value as 'page' | 'inline')}>
          <option value="page">Trang riêng</option>
          <option value="inline">Inline trong trang</option>
        </select>
      </label>
      <h2>Các cột</h2>
      <ColumnEditor
        key={tpl}
        initial={template.columns}
        saveLabel="Tạo database"
        onCancel={onCancel}
        onSave={async (cols) => {
          if (!name.trim()) return setErr('Hãy đặt tên cho database')
          try { setErr(''); await onCreate(name.trim(), cols, display) } catch (e) { setErr((e as Error).message) }
        }}
      />
      <p><button onClick={() => void importCsv()}>Hoặc nhập từ tệp CSV / Excel (.xlsx)…</button> <span className="status">Dòng đầu là tên cột; kiểu cột được đoán từ dữ liệu. Excel: lưu thành CSV UTF-8 rồi nhập.</span></p>
      {err && <p role="alert" className="status">{err}</p>}
    </div>
  )
}
