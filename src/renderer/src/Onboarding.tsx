import { useState } from 'react'
import { Logo } from './Logo'
import { tr } from './i18n'

export interface Location { path: string; inOneDrive: boolean }

/**
 * Where to keep the notes. Shown on first start, from the workspace menu ("Thêm / mở workspace")
 * and from Settings › Lưu trữ & đồng bộ › "Di chuyển…" (mode "move": the workspace is copied there).
 */
export function Onboarding({ mode, recent, oneDrive, current, onChoose, onOpen, onCreate, onCancel }: {
  mode: 'first' | 'add' | 'move'
  recent: Location[]
  oneDrive: string[]
  current?: string
  /** Pick a folder with the system dialog (add: open it; move: copy the workspace into it). */
  onChoose: () => void
  onOpen: (ws: string) => void
  /** add: create a workspace named `name` inside this OneDrive folder; move: copy the workspace there. */
  onCreate: (parent: string, name: string) => void
  onCancel?: () => void
}) {
  const [name, setName] = useState('Notidian')
  const move = mode === 'move'
  return (
    <div className="empty onboarding">
      <div className="brand"><Logo /> Notidian</div>
      <h1>{move ? tr('Di chuyển workspace') : mode === 'first' ? tr('Chọn nơi lưu ghi chú') : tr('Thêm hoặc mở workspace')}</h1>
      <p className="dropzone-note">
        {move
          ? tr('App sao chép toàn bộ “{path}” sang nơi mới rồi chuyển sang đó. Bản cũ được giữ nguyên, bạn tự xoá khi đã chắc chắn.', { path: current ?? '' })
          : tr('Mỗi trang là một file Markdown (.md) thật trong thư mục bạn chọn. Đặt thư mục trong OneDrive để máy khác cũng thấy; app không gọi API của OneDrive, chỉ ghi file.')}
      </p>
      {!move && (
        <label>{tr('Tên thư mục mới')}{' '}
          <input value={name} onChange={(e) => setName(e.target.value)} aria-label={tr('Tên thư mục workspace mới')} />
        </label>
      )}
      {oneDrive.map((d) => (
        <button key={d} onClick={() => onCreate(d, name)}>{move ? tr('Chuyển vào {dir}', { dir: d }) : tr('Tạo “{name}” trong {dir}', { name, dir: d })}</button>
      ))}
      {oneDrive.length === 0 && <p className="status">{tr('Không tìm thấy thư mục OneDrive trên máy này. Bạn vẫn chọn được thư mục bất kỳ, nhưng sẽ không tự đồng bộ.')}</p>}
      <button onClick={onChoose}>{move ? tr('Chọn thư mục đích…') : tr('Chọn một thư mục có sẵn…')}</button>
      {!move && recent.length > 0 && <h2>{tr('Đã dùng gần đây')}</h2>}
      {!move && recent.map((r) => (
        <button key={r.path} className="link" onClick={() => onOpen(r.path)}>
          {r.path} <span className="status">{r.inOneDrive ? '· OneDrive' : '· ' + tr('chỉ trên máy này')}</span>
        </button>
      ))}
      {onCancel && <button className="link" onClick={onCancel}>{tr('Quay lại')}</button>}
    </div>
  )
}
