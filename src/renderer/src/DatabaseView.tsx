import { useCallback, useEffect, useMemo, useState } from 'react'
import type { Database } from '../../main/databases'
import { sortRows, filterRows, type Filter, type SortDir } from '../../main/dbquery'
import { ColumnEditor } from './ColumnEditor'

export function DatabaseView({ path }: { path: string }) {
  const [db, setDb] = useState<Database | null>(null)
  const [err, setErr] = useState('')
  const [sortCol, setSortCol] = useState('')
  const [sortDir, setSortDir] = useState<SortDir>('asc')
  const [filters, setFilters] = useState<Filter[]>([])
  const [editing, setEditing] = useState(false)

  const load = useCallback(async () => setDb(await window.api.readDatabase(path)), [path])
  useEffect(() => { load().catch((e) => setErr((e as Error).message)) }, [load])

  const run = async (fn: () => Promise<unknown>) => {
    try { setErr(''); await fn(); await load() } catch (e) { setErr((e as Error).message) }
  }

  const columns = db?.schema.columns ?? []
  const rows = useMemo(() => {
    if (!db) return []
    const filtered = filterRows(db.rows, columns, filters)
    return sortRows(filtered, columns.find((c) => c.id === sortCol), sortDir)
  }, [db, columns, filters, sortCol, sortDir])

  if (!db) return <div className="doc status">{err || 'Đang tải…'}</div>

  const setFilter = (column: string, value: string) =>
    setFilters([...filters.filter((f) => f.column !== column), { column, value }])
  const filterValue = (id: string) => filters.find((f) => f.column === id)?.value ?? ''

  return (
    <div className="doc dbview">
      <h1>{db.schema.name}</h1>

      <div className="toolbar">
        <label>Sắp xếp{' '}
          <select value={sortCol} onChange={(e) => setSortCol(e.target.value)}>
            <option value="">Không</option>
            {columns.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
        </label>
        <button aria-label="Đổi chiều sắp xếp" disabled={!sortCol} onClick={() => setSortDir(sortDir === 'asc' ? 'desc' : 'asc')}>
          {sortDir === 'asc' ? '↑ Tăng dần' : '↓ Giảm dần'}
        </button>
        <button onClick={() => setEditing(!editing)} aria-expanded={editing}>Cài đặt cột</button>
        {filters.some((f) => f.value) && <button onClick={() => setFilters([])}>Bỏ lọc</button>}
      </div>

      {editing && (
        <ColumnEditor
          initial={columns}
          saveLabel="Lưu cột"
          onCancel={() => setEditing(false)}
          onSave={(cols) => run(async () => { await window.api.updateSchema(path, cols); setEditing(false) })}
        />
      )}

      <table>
        <thead>
          <tr>
            {columns.map((c) => <th key={c.id} scope="col">{c.name}</th>)}
            <th scope="col"><span className="sr">Thao tác</span></th>
          </tr>
          <tr className="filters">
            {columns.map((c) => (
              <td key={c.id}>
                {c.type === 'checkbox' ? (
                  <select aria-label={`Lọc ${c.name}`} value={filterValue(c.id)} onChange={(e) => setFilter(c.id, e.target.value)}>
                    <option value="">Tất cả</option><option value="true">Đã chọn</option><option value="false">Chưa chọn</option>
                  </select>
                ) : c.type === 'select' ? (
                  <select aria-label={`Lọc ${c.name}`} value={filterValue(c.id)} onChange={(e) => setFilter(c.id, e.target.value)}>
                    <option value="">Tất cả</option>
                    {c.options?.map((o) => <option key={o} value={o}>{o}</option>)}
                  </select>
                ) : (
                  <input aria-label={`Lọc ${c.name}`} placeholder="Lọc…" type={c.type === 'number' ? 'number' : c.type === 'date' ? 'date' : 'text'} value={filterValue(c.id)} onChange={(e) => setFilter(c.id, e.target.value)} />
                )}
              </td>
            ))}
            <td />
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.id}>
              {columns.map((c) => {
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
      <p className="status">
        {rows.length === db.rows.length ? `${db.rows.length} dòng` : `${rows.length} / ${db.rows.length} dòng`} · mỗi dòng là một file .md trong thư mục “{db.path}”
      </p>
      {err && <p role="alert" className="status">{err}</p>}
    </div>
  )
}
