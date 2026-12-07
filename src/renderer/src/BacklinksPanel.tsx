import { useEffect, useState } from 'react'
import type { Backlink } from '../../main/attachments'

export function BacklinksPanel({ page, onOpen }: { page: string; onOpen: (path: string) => void }) {
  const [links, setLinks] = useState<Backlink[]>([])
  useEffect(() => { window.api.backlinks(page).then(setLinks, () => setLinks([])) }, [page])
  return (
    <nav className="toc" aria-label="Liên kết ngược">
      <h2>Được liên kết từ ({links.length})</h2>
      {links.length === 0 && <span className="status">Chưa có trang nào liên kết tới trang này.</span>}
      {links.map((l) => <button key={l.path} onClick={() => onOpen(l.path)}>{l.title}</button>)}
    </nav>
  )
}
