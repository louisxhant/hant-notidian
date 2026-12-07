import { useEffect, useState } from 'react'
import type { Thread } from '../../main/comments'

export function CommentsPanel({ page, selection }: { page: string; selection: string }) {
  const [threads, setThreads] = useState<Thread[]>([])
  const [text, setText] = useState('')
  const [replies, setReplies] = useState<Record<string, string>>({})
  const [err, setErr] = useState('')

  useEffect(() => { window.api.listThreads(page).then(setThreads, (e) => setErr((e as Error).message)) }, [page])

  const run = async (fn: () => Promise<Thread[]>) => {
    try { setErr(''); setThreads(await fn()) } catch (e) { setErr((e as Error).message) }
  }
  const open = threads.filter((t) => !t.resolved)
  const done = threads.filter((t) => t.resolved)

  const card = (t: Thread) => (
    <div key={t.id} className="thread" style={{ opacity: t.resolved ? 0.7 : 1 }}>
      {t.anchor ? <blockquote>{t.anchor}</blockquote> : <div className="status">Cả trang</div>}
      {t.messages.map((m, i) => (
        <p key={i}><strong>{m.who}</strong> <span className="status">· {new Date(m.when).toLocaleString('vi-VN')}</span><br />{m.text}</p>
      ))}
      {!t.resolved ? (
        <div className="row">
          <input aria-label="Trả lời" placeholder="Trả lời…" value={replies[t.id] ?? ''} onChange={(e) => setReplies({ ...replies, [t.id]: e.target.value })} />
          <button onClick={() => run(async () => { const r = await window.api.replyThread(page, t.id, replies[t.id] ?? ''); setReplies({ ...replies, [t.id]: '' }); return r })}>Gửi</button>
          <button onClick={() => run(() => window.api.resolveThread(page, t.id, true))}>✓ Xử lý</button>
        </div>
      ) : (
        <button onClick={() => run(() => window.api.resolveThread(page, t.id, false))}>Mở lại</button>
      )}
    </div>
  )

  return (
    <aside className="comments" aria-label="Bình luận">
      <h2>Bình luận <span className="status">{open.length} đang mở · {done.length} đã xử lý</span></h2>
      <div className="newc">
        <div className="status">{selection ? `Gắn vào: “${selection.slice(0, 60)}”` : 'Gắn vào cả trang (bôi đen văn bản để gắn vào đoạn)'}</div>
        <textarea aria-label="Bình luận mới" rows={2} value={text} onChange={(e) => setText(e.target.value)} />
        <button onClick={() => run(async () => { const r = await window.api.addThread(page, selection, text); setText(''); return r })}>Bình luận</button>
      </div>
      {err && <p role="alert" className="status">{err}</p>}
      {open.map(card)}
      {done.length > 0 && <h3>Đã xử lý</h3>}
      {done.map(card)}
    </aside>
  )
}
