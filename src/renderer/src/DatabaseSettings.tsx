import { useEffect, useState } from 'react'
import type { Database, DbView } from '../../main/databases'
import type { Issue } from '../../main/dbtools'
import { ColumnEditor } from './ColumnEditor'
import { newColumnId } from '../../main/dbquery'

type Tab = 'general' | 'props' | 'templates' | 'advanced'
const TABS: [Tab, string][] = [['general', 'Chung'], ['props', 'Thuộc tính'], ['templates', 'Mẫu dòng'], ['advanced', 'Nâng cao']]

/** Drawer on the right of a database: general, properties, row templates, advanced. */
export function DatabaseSettings({ db, path, templates, onChanged, onClose, onDeleted }: {
  db: Database
  path: string
  templates: string[]
  onChanged: () => void
  onClose: () => void
  onDeleted: () => void
}) {
  const [tab, setTab] = useState<Tab>('general')
  const [msg, setMsg] = useState('')
  const [issues, setIssues] = useState<Issue[] | null>(null)
  const [desc, setDesc] = useState(db.schema.description ?? '')
  const [tplName, setTplName] = useState('')
  const [fromRow, setFromRow] = useState('')
  const [keys, setKeys] = useState<Record<string, string>>({})
  const [confirmDelete, setConfirmDelete] = useState(false)

  useEffect(() => { setDesc(db.schema.description ?? '') }, [db.schema.description])

  const act = async (fn: () => Promise<string | void>) => {
    try { setMsg((await fn()) ?? ''); onChanged() } catch (e) { setMsg((e as Error).message) }
  }
  const s = db.schema

  return (
    <aside className="drawer" aria-label="Cài đặt database">
      <header><h2>Cài đặt “{s.name}”</h2><button aria-label="Đóng" onClick={onClose}>✕</button></header>
      <div role="tablist" aria-label="Nhóm cài đặt database" className="tabs">
        {TABS.map(([id, label]) => <button key={id} role="tab" aria-selected={tab === id} className={tab === id ? 'on' : ''} onClick={() => { setTab(id); setMsg('') }}>{label}</button>)}
      </div>

      {tab === 'general' && (
        <section>
          <p><strong>Thư mục:</strong> <code>{db.path}</code> <span className="status">(tên database là tên thư mục; đổi tên thư mục trong Explorer khi app đóng)</span></p>
          <label>Mô tả
            <textarea rows={3} value={desc} onChange={(e) => setDesc(e.target.value)} onBlur={() => desc !== (s.description ?? '') && void act(async () => { await window.api.updateDbSettings(path, { description: desc }); return 'Đã lưu mô tả' })} />
          </label>
          <label>Kiểu xem mặc định
            <select value={s.defaultView ?? 'table'} onChange={(e) => void act(async () => { await window.api.updateDbSettings(path, { defaultView: e.target.value as DbView }); return 'Đã lưu' })}>
              <option value="table">Bảng</option><option value="kanban">Kanban</option><option value="calendar">Lịch</option>
            </select>
          </label>
          <label>Hiển thị
            <select value={s.display ?? 'page'} onChange={(e) => void act(async () => { await window.api.updateDbSettings(path, { display: e.target.value as 'page' | 'inline' }); return 'Đã lưu' })}>
              <option value="page">Trang riêng</option><option value="inline">Inline trong trang</option>
            </select>
          </label>
          <p className="status">Inline: hiện chỉ lưu lựa chọn; trang vẫn chèn liên kết tới database.</p>
        </section>
      )}

      {tab === 'props' && (
        <section>
          <p className="status">Thứ tự lựa chọn của cột “Lựa chọn” cũng là thứ tự sắp xếp. Cột ẩn vẫn giữ dữ liệu trong file.</p>
          <ColumnEditor key={JSON.stringify(s.columns)} initial={s.columns} saveLabel="Lưu cột" onSave={(cols) => void act(async () => { await window.api.updateSchema(path, cols); return 'Đã lưu cột' })} />
          <h3>Khoá frontmatter</h3>
          <p className="status" role="note">⚠ Đổi khoá ghi lại frontmatter của <strong>mọi file dòng</strong>. Nếu OneDrive đang đồng bộ ở máy khác có thể sinh bản xung đột; hãy đợi OneDrive đồng bộ xong và chỉ mở app ở một máy.</p>
          <ul>
            {s.columns.map((c) => (
              <li key={c.id}>
                <span>{c.name}</span>
                <input aria-label={`Khoá của ${c.name}`} value={keys[c.id] ?? c.id} onChange={(e) => setKeys({ ...keys, [c.id]: e.target.value })} />
                <button disabled={(keys[c.id] ?? c.id) === c.id} onClick={() => void act(async () => { const r = await window.api.renameColumnKey(path, c.id, keys[c.id]); setKeys({}); return `Đã đổi khoá, ghi lại ${r.rows} file` })}>Đổi khoá</button>
                <button onClick={() => setKeys({ ...keys, [c.id]: newColumnId(c.name, s.columns.map((x) => x.id).filter((x) => x !== c.id)) })}>Từ tên</button>
              </li>
            ))}
          </ul>
        </section>
      )}

      {tab === 'templates' && (
        <section>
          <p className="status">Mẫu dòng lưu trong thư mục <code>_templates/</code> của database (file .md: giá trị cột + nội dung).</p>
          <ul>
            {templates.length === 0 && <li className="status">Chưa có mẫu nào.</li>}
            {templates.map((t) => (
              <li key={t}>
                <span>{t}{t === s.defaultTemplate ? ' · mặc định' : ''}</span>
                <button onClick={() => void act(async () => { await window.api.updateDbSettings(path, { defaultTemplate: t === s.defaultTemplate ? '' : t }); return 'Đã lưu' })}>{t === s.defaultTemplate ? 'Bỏ mặc định' : 'Đặt mặc định'}</button>
                <button onClick={() => void act(async () => { await window.api.deleteRowTemplate(path, t); if (t === s.defaultTemplate) await window.api.updateDbSettings(path, { defaultTemplate: '' }); return `Đã xoá mẫu “${t}”` })}>Xoá</button>
              </li>
            ))}
          </ul>
          <label>Tên mẫu mới <input value={tplName} onChange={(e) => setTplName(e.target.value)} /></label>
          <label>Lấy từ dòng
            <select value={fromRow} onChange={(e) => setFromRow(e.target.value)}>
              <option value="">Giá trị mặc định của cột</option>
              {db.rows.map((r) => <option key={r.id} value={r.id}>{String(r.values[s.columns.find((c) => c.type === 'text')?.id ?? ''] ?? '') || r.id}</option>)}
            </select>
          </label>
          <button disabled={!tplName.trim()} onClick={() => void act(async () => { await window.api.saveRowTemplate(path, tplName, fromRow || undefined); setTplName(''); return 'Đã lưu mẫu' })}>Lưu mẫu</button>
        </section>
      )}

      {tab === 'advanced' && (
        <section>
          <h3>Kiểm tra dữ liệu</h3>
          <p className="status">Tìm giá trị sai sau khi sửa file .md bên ngoài app: chữ trong cột số, ngày sai, lựa chọn không có trong danh sách, thiếu khoá.</p>
          <button onClick={() => void act(async () => { const r = await window.api.validateDatabase(path); setIssues(r); return r.length ? `${r.length} vấn đề` : 'Dữ liệu hợp lệ' })}>Kiểm tra ngay</button>
          {issues && issues.length > 0 && <ul>{issues.slice(0, 50).map((i, k) => <li key={k}><code>{i.row}</code> · {i.column}: {i.problem}</li>)}</ul>}
          <h3>Xuất</h3>
          <button onClick={() => void act(async () => { const r = await window.api.exportCsv(path); return r ? `Đã xuất ${r.rows} dòng ra ${r.file}` : '' })}>Xuất CSV…</button>
          <h3>Xoá database</h3>
          <p className="status">Cả thư mục chuyển vào thùng rác; khôi phục được trong 30 ngày.</p>
          {!confirmDelete
            ? <button className="danger" onClick={() => setConfirmDelete(true)}>Xoá database…</button>
            : <p role="alert">Chuyển “{s.name}” ({db.rows.length} dòng) vào thùng rác? <button className="danger" onClick={() => void act(async () => { await window.api.deleteDatabase(path); onDeleted() })}>Xoá</button> <button onClick={() => setConfirmDelete(false)}>Huỷ</button></p>}
        </section>
      )}
      <p className="status" role="status">{msg}</p>
    </aside>
  )
}
