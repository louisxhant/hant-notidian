import { useCallback, useEffect, useState } from 'react'
import type { Database } from '../../main/databases'

export function DatabaseView({ path }: { path: string }) {
  const [db, setDb] = useState<Database | null>(null)
  const [err, setErr] = useState('')

  const load = useCallback(async () => setDb(await window.api.readDatabase(path)), [path])
  useEffect(() => { load().catch((e) => setErr((e as Error).message)) }, [load])

  const run = async (fn: () => Promise<unknown>) => {
    try { setErr(''); await fn(); await load() } catch (e) { setErr((e as Error).message) }
  }

  if (!db) return <div className="doc status">{err || 'Đang tải…'}</div>

  return (
    <div className="doc dbview">
      <h1>{db.schema.name}</h1>
      <table>
        <thead>
          <tr>
            {db.schema.columns.map((c) => <th key={c.id} scope="col">{c.name}</th>)}
            <th scope="col"><span className="sr">Thao tác</span></th>
          </tr>
        </thead>
        <tbody>
          {db.rows.map((r) => (
            <tr key={r.id}>
              {db.schema.columns.map((c) => {
                const v = r.values[c.id]
                const label = `${c.name} – ${r.id}`
                const save = (val: unknown) => run(() => window.api.updateCell(path, r.id, c.id, val))
                return (
                  <td key={c.id}>
                    {c.type === 'checkbox' ? (
                      <input type="checkbox" aria-label={label} checked={Boolean(v)} onChange={(e) => save(e.target.checked)} />
                    ) : c.type === 'select' ? (
                      <select aria-label={label} value={String(v ?? '')} onChange={(e) => save(e.target.value)}>
                        <option value="" />
                        {c.options?.map((o) => <option key={o} value={o}>{o}</option>)}
                      </select>
                    ) : (
                      <input
                        aria-label={label}
                        type={c.type === 'number' ? 'number' : c.type === 'date' ? 'date' : 'text'}
                        defaultValue={String(v ?? '')}
                        onBlur={(e) => { if (e.target.value !== String(v ?? '')) save(e.target.value) }}
                      />
                    )}
                  </td>
                )
              })}
              <td><button onClick={() => run(() => window.api.deleteRow(path, r.id))} aria-label={`Xoá dòng ${r.id}`}>Xoá</button></td>
            </tr>
          ))}
        </tbody>
      </table>
      <button onClick={() => run(() => window.api.addRow(path))}>+ Dòng mới</button>
      <p className="status">{db.rows.length} dòng · mỗi dòng là một file .md trong thư mục “{db.path}”</p>
      {err && <p role="alert" className="status">{err}</p>}
    </div>
  )
}
