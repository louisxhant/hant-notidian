import { useEffect, useState } from 'react'
import { Logo } from './Logo'
import { tr } from './i18n'
import { isWeb } from './webapi'
import type { HkbStatus } from '../../main/hkbDesktop'

export interface Location { path: string; inOneDrive: boolean }

/**
 * Where to keep the notes. Shown on first start, from the workspace menu ("Thêm / mở workspace")
 * and from Settings › Lưu trữ & đồng bộ › "Di chuyển…" (mode "move": the workspace is copied there).
 */
export function Onboarding({ mode, recent, oneDrive, current, onChoose, onOpen, onCreate, onCancel, onHkbChanged }: {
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
  /** HKB was connected or disconnected: the sidebar reloads. */
  onHkbChanged?: () => void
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
      {!move && !isWeb() && <HkbSection hasWorkspace={!!current} onChanged={onHkbChanged} />}
      {onCancel && <button className="link" onClick={onCancel}>{tr('Quay lại')}</button>}
    </div>
  )
}

/**
 * Knowledge bases (hant-notidian#102): HKB, signed in on its web page in the browser. Its documents and Tasks then show
 * under `HKB/` in the open workspace, read and written in HKB; nothing of it is copied into the folder.
 */
function HkbSection({ hasWorkspace, onChanged }: { hasWorkspace: boolean; onChanged?: () => void }) {
  const [st, setSt] = useState<HkbStatus | null>(null)
  useEffect(() => { window.api.hkbStatus().then(setSt, () => setSt(null)) }, [])
  if (!st?.available) return null
  const host = st.origin.replace(/^https?:\/\//, '')
  const run = async (fn: () => Promise<HkbStatus>) => {
    setSt({ ...st, state: fn === window.api.hkbLogin ? 'connecting' : st.state, error: undefined })
    try {
      const next = await fn()
      setSt(next)
      onChanged?.()
    } catch (e) {
      setSt({ ...st, error: (e as Error).message })
    }
  }
  return (
    <section className="kbsection" aria-label={tr('Knowledge base')}>
      <h2>{tr('Knowledge base')}</h2>
      {st.state === 'on' ? (
        <>
          <p className="status">{tr('Đã kết nối HKB ({host}). Tài liệu và Tasks nằm trong thư mục HKB ở thanh bên, đọc và ghi thẳng trên HKB.', { host })}</p>
          {!hasWorkspace && <p className="status">{tr('Chọn hoặc tạo workspace ở trên để thấy thư mục HKB.')}</p>}
          <button className="link" onClick={() => void run(window.api.hkbLogout)}>{tr('Ngắt kết nối HKB')}</button>
        </>
      ) : st.state === 'connecting' ? (
        <>
          <p className="status">{tr('Đang chờ đăng nhập trên trình duyệt…')}</p>
          <button className="link" onClick={() => void run(window.api.hkbLogout)}>{tr('Huỷ')}</button>
        </>
      ) : (
        <>
          <p className="dropzone-note">{tr('Thêm HKB để mở tài liệu và Tasks của HKB ngay trong Notidian. Bạn đăng nhập trên trang web của HKB; app chỉ giữ token đã mã hoá trên máy này, không lưu mật khẩu và không chép dữ liệu HKB vào workspace.')}</p>
          {st.state === 'expired' && <p className="status">{tr('Phiên HKB đã hết, hãy đăng nhập lại.')}</p>}
          <button onClick={() => void run(window.api.hkbLogin)}>{tr('Đăng nhập HKB ({host}) trên web…', { host })}</button>
        </>
      )}
      {!st.persistent && st.state === 'on' && <p className="status">{tr('Máy này không mã hoá được token: lần mở app sau cần đăng nhập lại.')}</p>}
      {st.error && <p role="alert" className="status">{st.error}</p>}
    </section>
  )
}
