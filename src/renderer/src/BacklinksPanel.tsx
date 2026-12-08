import { useEffect, useState } from 'react'
import type { Backlink } from '../../main/attachments'
import { tr } from './i18n'

export function BacklinksPanel({ page, onOpen }: { page: string; onOpen: (path: string) => void }) {
  const [links, setLinks] = useState<Backlink[]>([])
  useEffect(() => { window.api.backlinks(page).then(setLinks, () => setLinks([])) }, [page])
  return (
    <nav className="toc" aria-label={tr('Liên kết ngược')}>
      <h2>{tr('Được liên kết từ ({n})', { n: links.length })}</h2>
      {links.length === 0 && <span className="status">{tr('Chưa có trang nào liên kết tới trang này.')}</span>}
      {links.map((l) => <button key={l.path} onClick={() => onOpen(l.path)}>{l.title}</button>)}
    </nav>
  )
}
