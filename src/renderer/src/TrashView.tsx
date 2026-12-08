import { useCallback, useEffect, useState } from 'react'
import type { TrashEntry } from '../../main/trash'
import { tr, locale } from './i18n'

export function TrashView({ onChanged }: { onChanged: () => void }) {
  const [items, setItems] = useState<TrashEntry[]>([])
  const [msg, setMsg] = useState('')

  const load = useCallback(async () => setItems(await window.api.listTrash()), [])
  useEffect(() => { load() }, [load])

  const act = async (fn: () => Promise<string | void>) => {
    try {
      const r = await fn()
      setMsg(r ? tr('Đã khôi phục về {path}', { path: r }) : '')
      await load()
      onChanged()
    } catch (e) {
      setMsg((e as Error).message)
    }
  }

  return (
    <div className="doc trash">
      <h1>{tr('Thùng rác')}</h1>
      <p className="status">{tr('Trang và dòng database đã xoá nằm ở .workspace/trash/ cho tới khi bạn xoá vĩnh viễn.')}</p>
      {items.length === 0 && <p>{tr('Thùng rác trống.')}</p>}
      <ul>
        {items.map((t) => (
          <li key={t.id}>
            <span><strong>{t.original}</strong><br /><span className="status">{new Date(t.deletedAt).toLocaleString(locale())}</span></span>
            <button onClick={() => act(() => window.api.restoreTrash(t.id))}>{tr('Khôi phục')}</button>
            <button onClick={() => { if (window.confirm(tr('Xoá vĩnh viễn “{name}”?', { name: t.original }))) act(() => window.api.purgeTrash(t.id)) }}>{tr('Xoá vĩnh viễn')}</button>
          </li>
        ))}
      </ul>
      <p className="status" role="status">{msg}</p>
    </div>
  )
}
