import { useEffect, useState } from 'react'
import { Logo } from './Logo'
import { tr } from './i18n'
import { isWeb } from './webapi'
import type { HkbStatus } from '../../main/hkbDesktop'

export interface Location {
  path: string
  inOneDrive: boolean
  /** An HKB workspace (desktop, hant-notidian#104): the address of its HKB. */
  hkb?: string
}

/**
 * Where to keep the notes. Shown on first start, from the workspace menu ("Thêm / mở workspace")
 * and from Settings › Lưu trữ & đồng bộ › "Di chuyển…" (mode "move": the workspace is copied there).
 */
export function Onboarding({ mode, recent, oneDrive, current, onChoose, onOpen, onCreate, onCancel, onAddHkb }: {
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
  /** Sign in to the HKB at this address and open its workspace (desktop); rejects with the reason it did not. */
  onAddHkb?: (url: string) => Promise<void>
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
          {r.hkb ? `HKB · ${placeLabel(r).detail}` : r.path} <span className="status">{r.hkb ? '' : r.inOneDrive ? '· OneDrive' : '· ' + tr('chỉ trên máy này')}</span>
        </button>
      ))}
      {!move && !isWeb() && onAddHkb && <HkbSection onAdd={onAddHkb} />}
      {onCancel && <button className="link" onClick={onCancel}>{tr('Quay lại')}</button>}
    </div>
  )
}

/** How the switcher and the lists name a workspace: an HKB by "HKB" and its address, a folder by its path. */
export function placeLabel(l: Location): { name: string; detail: string } {
  if (l.hkb) return { name: 'HKB', detail: l.hkb.replace(/^https:\/\//, '') }
  return { name: l.path.split(/[\\/]/).filter(Boolean).pop() ?? l.path, detail: l.path }
}

/**
 * Knowledge bases (hant-notidian#102, #104): an HKB at the address the owner types, signed in on its web page in the
 * browser. It becomes a workspace of its own in the switcher; nothing of it is copied into a folder.
 */
function HkbSection({ onAdd }: { onAdd: (url: string) => Promise<void> }) {
  const [url, setUrl] = useState('')
  const [busy, setBusy] = useState(false)
  const [failure, setFailure] = useState('')
  const add = async () => {
    setFailure('')
    setBusy(true)
    try {
      await onAdd(url)
    } catch (e) {
      setFailure((e as Error).message)
    } finally {
      setBusy(false)
    }
  }
  return (
    <section className="kbsection" aria-label={tr('Knowledge base')}>
      <h2>{tr('Knowledge base')}</h2>
      <p className="dropzone-note">{tr('Thêm HKB thành một workspace riêng để mở tài liệu và Tasks của HKB ngay trong Notidian. Bạn đăng nhập trên trang web của HKB; app chỉ giữ token đã mã hoá trên máy này, không lưu mật khẩu.')}</p>
      <form onSubmit={(e) => { e.preventDefault(); if (!busy) void add() }}>
        <label>{tr('Địa chỉ HKB')}{' '}
          <input type="text" inputMode="url" autoComplete="url" spellCheck={false} value={url} placeholder="https://" disabled={busy} onChange={(e) => setUrl(e.target.value)} aria-label={tr('Địa chỉ HKB')} />
        </label>
        {busy ? (
          <>
            <p className="status">{tr('Đang chờ đăng nhập trên trình duyệt…')}</p>
            <button type="button" className="link" onClick={() => void window.api.hkbCancel()}>{tr('Huỷ')}</button>
          </>
        ) : (
          <button type="submit" disabled={!url.trim()}>{tr('Đăng nhập HKB trên web…')}</button>
        )}
      </form>
      {failure && <p role="alert" className="status">{failure}</p>}
    </section>
  )
}

/**
 * The open workspace is an HKB (hant-notidian#104): while it is not signed in (never yet, the session ended, or the
 * owner disconnected), say so and offer to sign in on the web.
 */
export function HkbSignIn({ onChanged }: { onChanged: () => void }) {
  const [st, setSt] = useState<HkbStatus | null>(null)
  const [busy, setBusy] = useState(false)
  const [failure, setFailure] = useState('')
  // a session can end while the workspace is open (HKB refused the token): follow it
  useEffect(() => {
    let live = true
    const read = () => window.api.hkbStatus().then((s) => { if (live) setSt(s) }, () => undefined)
    void read()
    const t = window.setInterval(read, 5000)
    return () => { live = false; window.clearInterval(t) }
  }, [])
  if (!st?.available || !st.workspace || (st.state === 'on' && !busy)) return null
  const login = async () => {
    setFailure('')
    setBusy(true)
    setSt((s) => (s ? { ...s, state: 'connecting', error: undefined } : s))
    try {
      setSt(await window.api.hkbLogin())
      onChanged()
    } catch (e) {
      setFailure((e as Error).message)
      window.api.hkbStatus().then(setSt, () => undefined)
    } finally {
      setBusy(false)
    }
  }
  const error = failure || st.error
  return (
    <section className="kbsection" aria-label={tr('Đăng nhập HKB')}>
      {st.state === 'connecting' ? (
        <>
          <p className="status">{tr('Đang chờ đăng nhập trên trình duyệt…')}</p>
          <button className="link" onClick={() => void window.api.hkbCancel()}>{tr('Huỷ')}</button>
        </>
      ) : (
        <>
          <p className="status">{st.state === 'expired' && !error ? tr('Phiên HKB đã hết, hãy đăng nhập lại.') : tr('Workspace này chưa đăng nhập HKB.')}</p>
          <button disabled={busy} onClick={() => void login()}>{tr('Đăng nhập HKB trên web…')}</button>
        </>
      )}
      {!st.persistent && <p className="status">{tr('Máy này không mã hoá được token: lần mở app sau cần đăng nhập lại.')}</p>}
      {error && <p role="alert" className="status">{error}</p>}
    </section>
  )
}
