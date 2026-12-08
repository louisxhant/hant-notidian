import { useEffect, useState } from 'react'
import type { Database, DbView } from '../../main/databases'
import type { Issue } from '../../main/dbtools'
import { ColumnEditor } from './ColumnEditor'
import { newColumnId } from '../../main/dbquery'
import { tr } from './i18n'

type Tab = 'general' | 'props' | 'templates' | 'advanced'
const tabs = (): [Tab, string][] => [['general', tr('Chung')], ['props', tr('Thuộc tính')], ['templates', tr('Mẫu dòng')], ['advanced', tr('Nâng cao')]]

/** Problems come from the main process in Vietnamese; show the known ones in the current language. */
function problemText(p: string): string {
  if (p === 'thiếu khoá trong file') return tr('thiếu khoá trong file')
  const m = /^“(.*)” (không phải số|không phải true\/false|không phải ngày YYYY-MM-DD|không có trong danh sách lựa chọn)$/s.exec(p)
  if (!m) return p
  const v = { v: m[1] }
  if (m[2] === 'không phải số') return tr('“{v}” không phải số', v)
  if (m[2] === 'không phải true/false') return tr('“{v}” không phải true/false', v)
  if (m[2] === 'không phải ngày YYYY-MM-DD') return tr('“{v}” không phải ngày YYYY-MM-DD', v)
  return tr('“{v}” không có trong danh sách lựa chọn', v)
}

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
    <aside className="drawer" aria-label={tr('Cài đặt database')}>
      <header><h2>{tr('Cài đặt “{name}”', { name: s.name })}</h2><button aria-label={tr('Đóng')} onClick={onClose}>✕</button></header>
      <div role="tablist" aria-label={tr('Nhóm cài đặt database')} className="tabs">
        {tabs().map(([id, label]) => <button key={id} role="tab" aria-selected={tab === id} className={tab === id ? 'on' : ''} onClick={() => { setTab(id); setMsg('') }}>{label}</button>)}
      </div>

      {tab === 'general' && (
        <section>
          <p><strong>{tr('Thư mục:')}</strong> <code>{db.path}</code> <span className="status">({tr('tên database là tên thư mục; đổi tên thư mục trong Explorer khi app đóng')})</span></p>
          <label>{tr('Mô tả')}
            <textarea rows={3} value={desc} onChange={(e) => setDesc(e.target.value)} onBlur={() => desc !== (s.description ?? '') && void act(async () => { await window.api.updateDbSettings(path, { description: desc }); return tr('Đã lưu mô tả') })} />
          </label>
          <label>{tr('Kiểu xem mặc định')}
            <select value={s.defaultView ?? 'table'} onChange={(e) => void act(async () => { await window.api.updateDbSettings(path, { defaultView: e.target.value as DbView }); return tr('Đã lưu') })}>
              <option value="table">{tr('Bảng')}</option><option value="kanban">Kanban</option><option value="calendar">{tr('Lịch')}</option>
            </select>
          </label>
          <label>{tr('Hiển thị')}
            <select value={s.display ?? 'page'} onChange={(e) => void act(async () => { await window.api.updateDbSettings(path, { display: e.target.value as 'page' | 'inline' }); return tr('Đã lưu') })}>
              <option value="page">{tr('Trang riêng')}</option><option value="inline">{tr('Inline trong trang')}</option>
            </select>
          </label>
          <p className="status">{tr('Inline: hiện chỉ lưu lựa chọn; trang vẫn chèn liên kết tới database.')}</p>
        </section>
      )}

      {tab === 'props' && (
        <section>
          <p className="status">{tr('Thứ tự lựa chọn của cột “Lựa chọn” cũng là thứ tự sắp xếp. Cột ẩn vẫn giữ dữ liệu trong file.')}</p>
          <ColumnEditor key={JSON.stringify(s.columns)} initial={s.columns} saveLabel={tr('Lưu cột')} onSave={(cols) => void act(async () => { await window.api.updateSchema(path, cols); return tr('Đã lưu cột') })} />
          <h3>{tr('Khoá frontmatter')}</h3>
          <p className="status" role="note">{tr('⚠ Đổi khoá ghi lại frontmatter của mọi file dòng. Nếu OneDrive đang đồng bộ ở máy khác có thể sinh bản xung đột; hãy đợi OneDrive đồng bộ xong và chỉ mở app ở một máy.')}</p>
          <ul>
            {s.columns.map((c) => (
              <li key={c.id}>
                <span>{c.name}</span>
                <input aria-label={tr('Khoá của {name}', { name: c.name })} value={keys[c.id] ?? c.id} onChange={(e) => setKeys({ ...keys, [c.id]: e.target.value })} />
                <button disabled={(keys[c.id] ?? c.id) === c.id} onClick={() => void act(async () => { const r = await window.api.renameColumnKey(path, c.id, keys[c.id]); setKeys({}); return tr('Đã đổi khoá, ghi lại {n} file', { n: r.rows }) })}>{tr('Đổi khoá')}</button>
                <button onClick={() => setKeys({ ...keys, [c.id]: newColumnId(c.name, s.columns.map((x) => x.id).filter((x) => x !== c.id)) })}>{tr('Từ tên')}</button>
              </li>
            ))}
          </ul>
        </section>
      )}

      {tab === 'templates' && (
        <section>
          <p className="status">{tr('Mẫu dòng lưu trong thư mục _templates/ của database (file .md: giá trị cột + nội dung).')}</p>
          <ul>
            {templates.length === 0 && <li className="status">{tr('Chưa có mẫu nào.')}</li>}
            {templates.map((t) => (
              <li key={t}>
                <span>{t === s.defaultTemplate ? tr('{name} · mặc định', { name: t }) : t}</span>
                <button onClick={() => void act(async () => { await window.api.updateDbSettings(path, { defaultTemplate: t === s.defaultTemplate ? '' : t }); return tr('Đã lưu') })}>{t === s.defaultTemplate ? tr('Bỏ mặc định') : tr('Đặt mặc định')}</button>
                <button onClick={() => void act(async () => { await window.api.deleteRowTemplate(path, t); if (t === s.defaultTemplate) await window.api.updateDbSettings(path, { defaultTemplate: '' }); return tr('Đã xoá mẫu “{name}”', { name: t }) })}>{tr('Xoá')}</button>
              </li>
            ))}
          </ul>
          <label>{tr('Tên mẫu mới')} <input value={tplName} onChange={(e) => setTplName(e.target.value)} /></label>
          <label>{tr('Lấy từ dòng')}
            <select value={fromRow} onChange={(e) => setFromRow(e.target.value)}>
              <option value="">{tr('Giá trị mặc định của cột')}</option>
              {db.rows.map((r) => <option key={r.id} value={r.id}>{String(r.values[s.columns.find((c) => c.type === 'text')?.id ?? ''] ?? '') || r.id}</option>)}
            </select>
          </label>
          <button disabled={!tplName.trim()} onClick={() => void act(async () => { await window.api.saveRowTemplate(path, tplName, fromRow || undefined); setTplName(''); return tr('Đã lưu mẫu') })}>{tr('Lưu mẫu')}</button>
        </section>
      )}

      {tab === 'advanced' && (
        <section>
          <h3>{tr('Kiểm tra dữ liệu')}</h3>
          <p className="status">{tr('Tìm giá trị sai sau khi sửa file .md bên ngoài app: chữ trong cột số, ngày sai, lựa chọn không có trong danh sách, thiếu khoá.')}</p>
          <button onClick={() => void act(async () => { const r = await window.api.validateDatabase(path); setIssues(r); return r.length ? tr('{n} vấn đề', { n: r.length }) : tr('Dữ liệu hợp lệ') })}>{tr('Kiểm tra ngay')}</button>
          {issues && issues.length > 0 && <ul>{issues.slice(0, 50).map((i, k) => <li key={k}><code>{i.row}</code> · {i.column}: {problemText(i.problem)}</li>)}</ul>}
          <h3>{tr('Xuất')}</h3>
          <button onClick={() => void act(async () => { const r = await window.api.exportCsv(path); return r ? tr('Đã xuất {n} dòng ra {file}', { n: r.rows, file: r.file }) : '' })}>{tr('Xuất CSV…')}</button>
          <h3>{tr('Xoá database')}</h3>
          <p className="status">{tr('Cả thư mục chuyển vào thùng rác; khôi phục được trong 30 ngày.')}</p>
          {!confirmDelete
            ? <button className="danger" onClick={() => setConfirmDelete(true)}>{tr('Xoá database…')}</button>
            : <p role="alert">{tr('Chuyển “{name}” ({n} dòng) vào thùng rác?', { name: s.name, n: db.rows.length })} <button className="danger" onClick={() => void act(async () => { await window.api.deleteDatabase(path); onDeleted() })}>{tr('Xoá')}</button> <button onClick={() => setConfirmDelete(false)}>{tr('Huỷ')}</button></p>}
        </section>
      )}
      <p className="status" role="status">{msg}</p>
    </aside>
  )
}
