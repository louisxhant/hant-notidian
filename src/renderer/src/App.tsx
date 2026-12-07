import { useCallback, useEffect, useRef, useState } from 'react'
import { Editor } from './Editor'
import { Settings, loadAppearance, applyAppearance, type Appearance } from './Settings'
import { CommentsPanel } from './CommentsPanel'
import { SearchBox } from './SearchBox'
import { DatabaseView } from './DatabaseView'
import { ConflictPanel, type Conflict } from './ConflictPanel'

interface PageNode { name: string; path: string; isDir: boolean; children?: PageNode[] }
interface Page { path: string; data: Record<string, unknown>; body: string }

function Tree({ nodes, active, onOpen }: { nodes: PageNode[]; active: string | null; onOpen: (p: string) => void }) {
  return (
    <>
      {nodes.map((n) =>
        n.isDir ? (
          <details key={n.path} open>
            <summary className="node">{n.name}</summary>
            <div style={{ paddingLeft: 16 }}>
              <Tree nodes={n.children ?? []} active={active} onOpen={onOpen} />
            </div>
          </details>
        ) : (
          <button key={n.path} className={'node' + (n.path === active ? ' active' : '')} onClick={() => onOpen(n.path)}>
            {n.name}
          </button>
        )
      )}
    </>
  )
}

export function App() {
  const [root, setRoot] = useState<string | null>(null)
  const [tree, setTree] = useState<PageNode[]>([])
  const [page, setPage] = useState<Page | null>(null)
  const [status, setStatus] = useState('')
  const [conflicts, setConflicts] = useState<Conflict[]>([])
  const [showConflicts, setShowConflicts] = useState(false)
  const [dbs, setDbs] = useState<{ path: string; name: string }[]>([])
  const [showSettings, setShowSettings] = useState(false)
  const [appearance, setAppearance] = useState<Appearance>(loadAppearance)
  const [debounceMs, setDebounceMs] = useState(1500)
  const [selection, setSelection] = useState('')
  const [searching, setSearching] = useState(false)
  const [openDb, setOpenDb] = useState<string | null>(null)
  const timer = useRef<number | undefined>(undefined)

  const refresh = useCallback(async () => {
    setTree(await window.api.listPages())
    setConflicts(await window.api.listConflicts())
    setDbs(await window.api.listDatabases())
  }, [])

  const choose = async () => {
    const r = await window.api.chooseWorkspace()
    if (!r) return
    setDebounceMs((await window.api.readConfig()).saveDebounceMs)
    setRoot(r)
    setPage(null)
    await refresh()
  }
  const open = async (p: string) => {
    setPage(await window.api.readPage(p))
    setStatus('')
  }
  const newDb = async () => {
    const name = window.prompt('Tên database mới')?.trim()
    if (!name) return
    try {
      const path = await window.api.createDatabase({
        name,
        columns: [
          { id: 'title', name: 'Tên', type: 'text' },
          { id: 'status', name: 'Trạng thái', type: 'select', options: ['Chưa bắt đầu', 'Đang làm', 'Xong'] },
          { id: 'due', name: 'Hạn', type: 'date' },
          { id: 'done', name: 'Hoàn thành', type: 'checkbox' }
        ]
      })
      await refresh()
      setShowConflicts(false); setShowSettings(false); setPage(null); setOpenDb(path)
    } catch (e) {
      setStatus((e as Error).message)
    }
  }
  const newPage = async () => {
    const name = window.prompt('Tên trang mới')?.trim()
    if (!name) return
    const rel = `${name}.md`
    try {
      await window.api.createPage(rel)
      await refresh()
      await open(rel)
    } catch (e) {
      setStatus((e as Error).message)
    }
  }

  // Autosave 1.5s after typing stops (atomic write in main process)
  const onChange = useCallback(
    (md: string) => {
      if (!page) return
      setStatus('Đang soạn…')
      window.clearTimeout(timer.current)
      timer.current = window.setTimeout(async () => {
        try {
          await window.api.writePage(page.path, page.data, md)
          setStatus('Đã lưu vào ổ đĩa')
        } catch (e) {
          setStatus('Lỗi lưu: ' + (e as Error).message)
        }
      }, debounceMs)
    },
    [page, debounceMs]
  )

  useEffect(() => () => window.clearTimeout(timer.current), [])

  useEffect(() => {
    window.api.currentWorkspace().then(async (r) => {
      if (!r) return
      setRoot(r)
      setDebounceMs((await window.api.readConfig()).saveDebounceMs)
      await refresh()
    })
  }, [refresh])

  useEffect(() => {
    applyAppearance(appearance)
    localStorage.setItem('appearance', JSON.stringify(appearance))
  }, [appearance])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault()
        setSearching((s) => !s)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  if (!root)
    return (
      <div className="empty">
        <h1>Chọn thư mục workspace</h1>
        <p>Chọn một thư mục trong OneDrive để lưu ghi chú dạng Markdown.</p>
        <button onClick={choose}>Chọn thư mục…</button>
      </div>
    )

  return (
    <div className="app">
      <nav className="side" aria-label="Điều hướng workspace">
        <div className="ws">{root}</div>
        <button onClick={() => setSearching(true)}>Tìm kiếm <span style={{ float: 'right', color: '#5E5B56' }}>Ctrl K</span></button>
        <button onClick={newPage}>+ Trang mới</button>
        <button onClick={newDb}>+ Database mới</button>
        <button onClick={() => { setPage(null); setOpenDb(null); setShowConflicts(false); setShowSettings(true) }}>Cài đặt</button>
        <button onClick={choose}>Đổi workspace</button>
        {conflicts.length > 0 && (
          <button onClick={() => setShowConflicts(true)} style={{ background: '#FDF0E1', color: '#8A4A0B' }}>
            ⚠ {conflicts.length} xung đột cần xử lý
          </button>
        )}
        <button onClick={refresh}>Làm mới</button>
        {dbs.length > 0 && <div className="ws">Database</div>}
        {dbs.map((d) => (
          <button key={d.path} className={'node' + (d.path === openDb ? ' active' : '')} onClick={() => { setShowConflicts(false); setShowSettings(false); setPage(null); setOpenDb(d.path) }}>
            ▦ {d.name}
          </button>
        ))}
        <Tree nodes={tree} active={page?.path ?? null} onOpen={(p) => { setShowConflicts(false); setShowSettings(false); setOpenDb(null); open(p) }} />
      </nav>
      <main className="main">
        {showSettings ? (
          <Settings appearance={appearance} onAppearance={setAppearance} onConfig={(c) => setDebounceMs(c.saveDebounceMs)} onDataChanged={refresh} />
        ) : showConflicts ? (
          <ConflictPanel
            conflicts={conflicts}
            onDone={async () => {
              await refresh()
              setPage(null)
            }}
          />
        ) : openDb ? (
          <DatabaseView key={openDb} path={openDb} />
        ) : page ? (
          <div className="pagewrap">
            <div className="doc">
              <div className="status" role="status">{status}</div>
              <Editor key={page.path} initial={page.body} onChange={onChange} onSelect={setSelection} />
            </div>
            <CommentsPanel key={page.path} page={page.path} selection={selection} />
          </div>
        ) : (
          <div className="doc status">Chọn một trang ở thanh bên hoặc tạo trang mới. {status}</div>
        )}
      </main>
      {searching && (
        <SearchBox
          onClose={() => setSearching(false)}
          onOpen={(p) => { setSearching(false); setShowConflicts(false); setShowSettings(false); setOpenDb(null); open(p) }}
        />
      )}
    </div>
  )
}
