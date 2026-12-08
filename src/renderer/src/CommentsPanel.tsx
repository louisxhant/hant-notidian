import { useEffect, useRef, useState } from 'react'
import { parseMentions, knownPeople, handle, type Thread } from '../../main/comments'
import { tr, locale } from './i18n'

const MENTION = /(?<![\p{L}\p{N}])@([\p{L}\p{N}][\p{L}\p{N}._-]*)/gu

/** Text of a message split into plain parts and @names. */
export function withMentions(text: string): (string | { name: string })[] {
  const out: (string | { name: string })[] = []
  let last = 0
  for (const m of text.matchAll(MENTION)) {
    const name = m[1].replace(/[._-]+$/, '')
    out.push(text.slice(last, m.index), { name })
    last = m.index! + 1 + name.length
  }
  out.push(text.slice(last))
  return out.filter((x) => x !== '')
}

const fold = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/đ/g, 'd')

/** Names that start with what was typed after the last "@" before the caret. */
export function mentionHits(head: string, people: string[]): { typed: string; hits: string[] } | null {
  const m = /(?<![\p{L}\p{N}])@([\p{L}\p{N}._-]*)$/u.exec(head)
  if (!m) return null
  return { typed: m[0], hits: people.filter((p) => fold(p).startsWith(fold(m[1])) && p !== m[1]).slice(0, 5) }
}

/** A textarea that offers known names after an "@". */
function MentionBox({ value, onChange, people, label, rows = 2, inputRef }: {
  value: string
  onChange: (v: string) => void
  people: string[]
  label: string
  rows?: number
  inputRef?: React.RefObject<HTMLTextAreaElement | null>
}) {
  const [caret, setCaret] = useState(0)
  const head = value.slice(0, caret)
  const found = mentionHits(head, people)
  const hits = found?.hits ?? []
  const pick = (name: string) => {
    const at = head.length - found!.typed.length
    onChange(`${value.slice(0, at)}@${name} ${value.slice(caret)}`)
    setCaret(at + name.length + 2)
  }
  return (
    <div className="mentionbox">
      <textarea
        ref={inputRef}
        aria-label={label}
        rows={rows}
        value={value}
        onChange={(e) => { onChange(e.target.value); setCaret(e.target.selectionStart) }}
        onKeyUp={(e) => setCaret(e.currentTarget.selectionStart)}
        onClick={(e) => setCaret(e.currentTarget.selectionStart)}
      />
      {hits.length > 0 && (
        <div role="listbox" aria-label={tr('Nhắc tên')} className="mentions">
          {hits.map((h) => <button key={h} role="option" aria-selected="false" onMouseDown={(ev) => { ev.preventDefault(); pick(h) }}>@{h}</button>)}
        </div>
      )}
    </div>
  )
}

export function CommentsPanel({ page, selection, threads, onThreads, me, focusId, composeSignal }: {
  page: string
  selection: string
  threads: Thread[]
  onThreads: (t: Thread[]) => void
  me: string
  focusId: string | null
  composeSignal: number
}) {
  const [text, setText] = useState('')
  const [replies, setReplies] = useState<Record<string, string>>({})
  const [err, setErr] = useState('')
  const box = useRef<HTMLTextAreaElement>(null)
  // the selection stays as the target of the new comment even after focus moves into the box
  const [anchor, setAnchor] = useState('')

  useEffect(() => { if (selection) setAnchor(selection) }, [selection])
  useEffect(() => { if (composeSignal) box.current?.focus() }, [composeSignal])
  useEffect(() => {
    if (focusId) document.getElementById(`thread-${focusId}`)?.scrollIntoView({ block: 'nearest' })
  }, [focusId])

  const run = async (fn: () => Promise<Thread[]>) => {
    try { setErr(''); onThreads(await fn()) } catch (e) { setErr((e as Error).message) }
  }
  const open = threads.filter((t) => !t.resolved)
  const done = threads.filter((t) => t.resolved)
  const myHandle = handle(me)
  const people = [...new Set([myHandle, ...knownPeople(threads)])].filter(Boolean)
  const mine = open.filter((t) => t.messages.some((m) => (m.mentions ?? parseMentions(m.text)).includes(myHandle) && m.who !== me)).length

  const body = (t: string) => withMentions(t).map((p, i) => (typeof p === 'string' ? p : <strong key={i} className={p.name === myHandle ? 'me' : 'mention'}>@{p.name}</strong>))

  const card = (t: Thread) => (
    <div key={t.id} id={`thread-${t.id}`} className={'thread' + (t.id === focusId ? ' focus' : '')} style={{ opacity: t.resolved ? 0.7 : 1 }}>
      {t.anchor ? <blockquote>{t.anchor}</blockquote> : <div className="status">{tr('Cả trang')}</div>}
      {t.messages.map((m, i) => (
        <p key={i}><strong>{m.who}</strong> <span className="status">· {new Date(m.when).toLocaleString(locale())}</span><br />{body(m.text)}</p>
      ))}
      {!t.resolved ? (
        <div className="row">
          <MentionBox label={tr('Trả lời')} rows={1} people={people} value={replies[t.id] ?? ''} onChange={(v) => setReplies({ ...replies, [t.id]: v })} />
          <button onClick={() => run(async () => { const r = await window.api.replyThread(page, t.id, replies[t.id] ?? ''); setReplies({ ...replies, [t.id]: '' }); return r })}>{tr('Gửi')}</button>
          <button onClick={() => run(() => window.api.resolveThread(page, t.id, true))}>{tr('✓ Xử lý')}</button>
        </div>
      ) : (
        <button onClick={() => run(() => window.api.resolveThread(page, t.id, false))}>{tr('Mở lại')}</button>
      )}
    </div>
  )

  return (
    <aside className="comments" aria-label={tr('Bình luận')}>
      <h2>{tr('Bình luận')} <span className="status">{tr('{open} đang mở · {done} đã xử lý', { open: open.length, done: done.length })}</span></h2>
      {mine > 0 && <div className="status" role="status">{tr('@ {n} luồng nhắc tên bạn', { n: mine })}</div>}
      <div className="newc">
        <div className="status">
          {anchor ? tr('Gắn vào: “{text}”', { text: anchor.slice(0, 60) }) : tr('Gắn vào cả trang (bôi đen văn bản để gắn vào đoạn)')}
          {anchor && <> <button className="link" onClick={() => setAnchor('')}>{tr('Gắn vào cả trang')}</button></>}
        </div>
        <MentionBox inputRef={box} label={tr('Bình luận mới')} people={people} value={text} onChange={setText} />
        <button onClick={() => run(async () => { const r = await window.api.addThread(page, anchor, text); setText(''); setAnchor(''); return r })}>{tr('Bình luận')}</button>
      </div>
      {err && <p role="alert" className="status">{err}</p>}
      {open.map(card)}
      {done.length > 0 && <h3>{tr('Đã xử lý')}</h3>}
      {done.map(card)}
    </aside>
  )
}
