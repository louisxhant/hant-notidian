import { useState } from 'react'
import type { Column } from '../../main/databases'
import { ColumnEditor } from './ColumnEditor'

const DEFAULT: Column[] = [
  { id: 'title', name: 'Tên', type: 'text' },
  { id: 'status', name: 'Trạng thái', type: 'select', options: ['Chưa bắt đầu', 'Đang làm', 'Xong'] },
  { id: 'due', name: 'Hạn', type: 'date' },
  { id: 'done', name: 'Hoàn thành', type: 'checkbox' }
]

export function NewDatabase({ onCreate, onCancel }: { onCreate: (name: string, cols: Column[]) => Promise<void>; onCancel: () => void }) {
  const [name, setName] = useState('')
  const [err, setErr] = useState('')

  return (
    <div className="doc newdb">
      <h1>Tạo database mới</h1>
      <label>Tên database{' '}
        <input value={name} onChange={(e) => setName(e.target.value)} placeholder="Ví dụ: Công việc" autoFocus />
      </label>
      <h2>Các cột</h2>
      <ColumnEditor
        initial={DEFAULT}
        saveLabel="Tạo database"
        onCancel={onCancel}
        onSave={async (cols) => {
          if (!name.trim()) return setErr('Hãy đặt tên cho database')
          try { setErr(''); await onCreate(name.trim(), cols) } catch (e) { setErr((e as Error).message) }
        }}
      />
      {err && <p role="alert" className="status">{err}</p>}
    </div>
  )
}
