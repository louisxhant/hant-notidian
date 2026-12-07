import { useCallback, useEffect, useRef, useState } from 'react'
import type { Column } from '../../main/databases'
import { Editor, type OutlineItem } from './Editor'
import { HistoryPanel } from './HistoryPanel'
import { TocPanel } from './TocPanel'
import { BacklinksPanel } from './BacklinksPanel'
import type { Editor as TipTapEditor } from '@tiptap/react'
import { Settings, loadAppearance, applyAppearance, type Appearance } from './Settings'
import { SearchBox } from './SearchBox'
import { DatabaseView } from './DatabaseView'
import { ConflictPanel, type Conflict } from './ConflictPanel'
import { NewDatabase } from './NewDatabase'
import { TrashView } from './TrashView'
import { CommentsPanel } from './CommentsPanel'
import type { Thread } from '../../main/comments'
import { describeSync, type Notice } from './syncNotice'
import { DEFAULT_KEYMAP, eventToKey, displayKey, type Keymap } from '../../main/keymap'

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

const isMac = typeof navigator !== 'undefined' && /Mac/i.test(navigator.platform)

type View = 'page' | 'db' | 'settings' | 'conflicts' | 'trash' | 'newdb'

export function App() {
  const [root, setRoot] = useState<string | null>(null)
  const [recent, setRecent] = useState<string[]>([])
  const [switcher, setSwitcher] = useState(false)
  const [tree, setTree] = useState<PageNode[]>([])
  const [page, setPage] = useState<Page | null>(null)
  const [status, setStatus] = useState('')
  const [conflicts, setConflicts] = useState<Conflict[]>([])
  const [dbs, setDbs] = useState<{ path: string; name: string }[]>([])
  const [view, setView] = useState<View>('page')
  const [appearance, setAppearance] = useState<Appearance>(loadAppearance)
  const [debounceMs, setDebounceMs] = useState(1500)
  const [selection, setSelection] = useState('')
  const [outline, setOutline] = useState<OutlineItem[]>([])
  const [tiptap, setTiptap] = useState<TipTapEditor | null>(null)
  const [linkStyle, setLinkStyle] = useState<'wiki' | 'markdown'>('wiki')
  const [picker, setPicker] = useState<((path: string) => void) | null>(null)
  const [showHistory, setShowHistory] = useState(false)
  const [inOneDrive, setInOneDrive] = useState<boolean | null>(null)
  const [searching, setSearching] = useState(false)
  const [openDb, setOpenDb] = useState<string | null>(null)
  const [threads, setThreads] = useState<Thread[]>([])
  const [me, setMe] = useState('')
  const [focusThread, setFocusThread] = useState<string | null>(null)
  const [compose, setCompose] = useState(0)
  const [keymap, setKeymap] = useState<Keymap>(DEFAULT_KEYMAP)
  const [notices, setNotices] = useState<(Notice & { id: number })[]>([])
  const noticeId = useRef(0)
  const pageRef = useRef<Page | null>(null)
  pageRef.current = page
  const timer = useRef<number | undefined>(undefined)
  const pending = useRef<{ path: string; data: Record<string, unknown>; md: string } | null>(null)

  const refresh = useCallback(async () => {
    setTree(await window.api.listPages())
    setConflicts(await window.api.listConflicts())
    setDbs(await window.api.listDatabases())
    setInOneDrive((await window.api.oneDrive()).inOneDrive)
  }, [])

  /** Write a not-yet-saved edit right now (used before switching page or workspace). */
  const flush = useCallback(async () => {
    window.clearTimeout(timer.current)
    const p = pending.current
    pending.current = null
    if (p) await window.api.writePage(p.path, p.data, p.md)
  }, [])

  const enter = async (r: string) => {
    const cfg = await window.api.readConfig()
    setDebounceMs(cfg.saveDebounceMs)
    setLinkStyle(cfg.linkStyle)
    setKeymap(await window.api.readKeymap())
    setRoot(r)
    setPage(null)
    setOpenDb(null)
    setView('page')
    setSwitcher(false)
    setRecent(await window.api.recentWorkspaces())
    await refresh()
  }
  const choose = async () => {
    await flush() // save the old workspace's pending edit before the root changes
    const r = await window.api.chooseWorkspace()
    if (r) await enter(r)
  }
  const switchTo = async (ws: string) => {
    try {
      await flush()
      await enter(await window.api.openWorkspace(ws))
    } catch (e) {
      setStatus((e as Error).message)
    }
  }
  const open = async (p: string) => {
    await flush()
    setOutline([])
    setPage(await window.api.readPage(p))
    setOpenDb(null)
    setView('page')
    setStatus('')
  }
  const openDatabase = async (path: string) => {
    await flush()
    setPage(null)
    setOpenDb(path)
    setView('db')
  }
  const go = async (v: View) => {
    await flush()
    setPage(null)
    setOpenDb(null)
    setView(v)
  }
  const createDb = async (name: string, columns: Column[]) => {
    const path = await window.api.createDatabase({ name, columns })
    await refresh()
    await openDatabase(path)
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
  const journal = async () => {
    try {
      const rel = await window.api.openJournal()
      await refresh()
      await open(rel)
    } catch (e) {
      setStatus((e as Error).message)
    }
  }
  const deletePage = async () => {
    if (!page || !window.confirm(`Chuyển “${page.path}” vào thùng rác?`)) return
    window.clearTimeout(timer.current)
    pending.current = null
    await window.api.deletePage(page.path)
    setPage(null)
    await refresh()
  }

  // Autosave after typing stops (atomic write in main process)
  const onChange = useCallback(
    (md: string) => {
      if (!page) return
      setStatus('Đang soạn…')
      window.clearTimeout(timer.current)
      pending.current = { path: page.path, data: page.data, md }
      timer.current = window.setTimeout(async () => {
        try {
          await flush()
          setStatus('Đã lưu vào ổ đĩa')
        } catch (e) {
          setStatus('Lỗi lưu: ' + (e as Error).message)
        }
      }, debounceMs)
    },
    [page, debounceMs, flush]
  )

  useEffect(() => () => window.clearTimeout(timer.current), [])
  // OneDrive changes noticed while the app is open: refresh the lists and tell the user
  useEffect(() => {
    if (!root) return
    return window.api.onSyncEvent((e) => {
      const n = describeSync(e, pageRef.current?.path ?? null, pending.current !== null)
      void refresh()
      if (!n) return
      const id = ++noticeId.current
      setNotices((l) => [...l.slice(-3), { ...n, id }])
      window.setTimeout(() => setNotices((l) => l.filter((x) => x.id !== id)), n.warn ? 20000 : 8000)
    })
  }, [root, refresh])
  useEffect(() => { window.api.whoami().then(setMe, () => undefined) }, [])
  useEffect(() => {
    setThreads([]); setFocusThread(null)
    if (page) window.api.listThreads(page.path).then(setThreads, () => undefined)
  }, [page?.path])

  useEffect(() => {
    window.api.currentWorkspace().then(async (r) => {
      setRecent(await window.api.recentWorkspaces())
      if (!r) return
      setRoot(r)
      const cfg = await window.api.readConfig()
      setDebounceMs(cfg.saveDebounceMs)
      setLinkStyle(cfg.linkStyle)
      setKeymap(await window.api.readKeymap())
      await refresh()
    })
  }, [refresh])

  useEffect(() => {
    applyAppearance(appearance)
    localStorage.setItem('appearance', JSON.stringify(appearance))
    if (appearance.theme !== 'system' || typeof matchMedia !== 'function') return
    // "Theo hệ thống": follow the OS when it switches between light and dark
    const mq = matchMedia('(prefers-color-scheme: dark)')
    const onChange = () => applyAppearance(appearance)
    mq.addEventListener('change', onChange)
    return () => mq.removeEventListener('change', onChange)
  }, [appearance])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (keymap.search && eventToKey(e) === keymap.search) {
        e.preventDefault()
        setSearching((s) => !s)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [keymap.search])

  if (!root)
    return (
      <div className="empty">
        <h1>Chọn thư mục workspace</h1>
        <p>Chọn một thư mục trong OneDrive để lưu ghi chú dạng Markdown.</p>
        <button onClick={choose}>Chọn thư mục…</button>
        {recent.map((r) => <button key={r} className="link" onClick={() => switchTo(r)}>{r}</button>)}
        {status && <p role="alert" className="status">{status}</p>}
      </div>
    )

  const wsName = root.split(/[\\/]/).filter(Boolean).pop() ?? root

  return (
    <div className="app">
      <nav className="side" aria-label="Điều hướng workspace">
        <div className="switcher">
          <button className="wsbtn" aria-haspopup="menu" aria-expanded={switcher} onClick={() => setSwitcher(!switcher)}>
            <span className="logo" aria-hidden="true">{wsName[0]?.toUpperCase()}</span>
            <span className="wsname"><strong>{wsName}</strong><span className="ws">{root}</span></span>
            <span aria-hidden="true">⇅</span>
          </button>
          {switcher && (
            <div role="menu" className="menu" aria-label="Chuyển workspace">
              {recent.map((r) => (
                <button key={r} role="menuitem" onClick={() => switchTo(r)}>
                  {r.toLowerCase() === root.toLowerCase() ? '✓ ' : ''}{r}
                </button>
              ))}
              <button role="menuitem" onClick={choose}>+ Mở thư mục khác…</button>
            </div>
          )}
        </div>
        <button onClick={() => setSearching(true)}>Tìm kiếm <span style={{ float: 'right', color: 'var(--muted)' }}>{keymap.search ? displayKey(keymap.search, isMac) : ''}</span></button>
        <button onClick={journal}>Nhật ký hôm nay</button>
        <button onClick={newPage}>+ Trang mới</button>
        <button onClick={() => go('newdb')}>+ Database mới</button>
        {conflicts.length > 0 && (
          <button className="warnbtn" onClick={() => go('conflicts')}>
            ⚠ {conflicts.length} xung đột cần xử lý
          </button>
        )}
        <button onClick={refresh}>Làm mới</button>
        {dbs.length > 0 && <div className="ws">Database</div>}
        {dbs.map((d) => (
          <button key={d.path} className={'node' + (d.path === openDb ? ' active' : '')} onClick={() => openDatabase(d.path)}>
            ▦ {d.name}
          </button>
        ))}
        <Tree nodes={tree} active={page?.path ?? null} onOpen={open} />
        <div style={{ marginTop: 'auto' }} className="side-foot">
          {inOneDrive !== null && (
            <div className="syncline" role="status">{inOneDrive ? '✓ Trong thư mục OneDrive' : '⚠ Không nằm trong OneDrive'}</div>
          )}
          <button onClick={() => go('trash')}>Thùng rác</button>
          <button onClick={() => go('settings')}>Cài đặt</button>
        </div>
      </nav>
      <main className="main">
        {view === 'settings' ? (
          <Settings keymap={keymap} onKeymap={setKeymap} appearance={appearance} onAppearance={setAppearance} onConfig={(c) => { setDebounceMs(c.saveDebounceMs); setLinkStyle(c.linkStyle) }} onDataChanged={refresh} onOpenConflicts={() => go('conflicts')} />
        ) : view === 'conflicts' ? (
          <ConflictPanel conflicts={conflicts} onDone={refresh} />
        ) : view === 'newdb' ? (
          <NewDatabase onCreate={createDb} onCancel={() => setView('page')} />
        ) : view === 'trash' ? (
          <TrashView onChanged={refresh} />
        ) : view === 'db' && openDb ? (
          <DatabaseView key={openDb} path={openDb} />
        ) : page ? (
          <div className="pagewrap">
            <div className="doc">
              <div className="pagebar">
                <span className="status" role="status">{status}</span>
                <button onClick={() => setShowHistory(true)}>Lịch sử phiên bản</button>
                <button onClick={() => window.api.reveal(page.path)}>Mở trong Explorer</button>
                <button onClick={deletePage}>Xoá trang</button>
              </div>
              <Editor key={page.path} initial={page.body} pagePath={page.path} linkStyle={linkStyle} keymap={keymap} threads={threads} onThread={setFocusThread} onComment={() => setCompose((n) => n + 1)} onNavigate={open} onPickPage={(insert) => { setPicker(() => insert); setSearching(true) }} onMessage={setStatus} onChange={onChange} onSelect={setSelection} onOutline={setOutline} onEditor={setTiptap} />
            </div>
            <div className="rightcol">
              <TocPanel items={outline} onJump={(pos) => tiptap?.chain().focus().setTextSelection(pos + 1).scrollIntoView().run()} />
              <BacklinksPanel key={'b' + page.path} page={page.path} onOpen={open} />
              <CommentsPanel key={page.path} page={page.path} selection={selection} threads={threads} onThreads={setThreads} me={me} focusId={focusThread} composeSignal={compose} />
            </div>
          </div>
        ) : (
          <div className="doc status">Chọn một trang ở thanh bên hoặc tạo trang mới. {status}</div>
        )}
      </main>
      {showHistory && page && (
        <HistoryPanel
          page={page.path}
          onClose={() => setShowHistory(false)}
          onRestore={async (id) => {
            await flush()
            await window.api.restoreVersion(page.path, id)
            setShowHistory(false)
            setPage(null) // remount the editor with the restored text
            await open(page.path)
          }}
        />
      )}
      <div className="toasts" role="status" aria-live="polite">
        {notices.map((n) => (
          <div key={n.id} className={'toast' + (n.warn ? ' warn' : '')}>
            <span>{n.text}</span>
            {n.action === 'conflicts' && <button onClick={() => { setNotices([]); void go('conflicts') }}>Xem</button>}
            {n.action === 'settings' && <button onClick={() => { setNotices([]); void go('settings') }}>Mở cài đặt</button>}
            {n.action === 'reload' && <button onClick={() => { setNotices([]); setPage(null); void open(n.path!) }}>Tải lại</button>}
            <button aria-label="Đóng thông báo" onClick={() => setNotices((l) => l.filter((x) => x.id !== n.id))}>✕</button>
          </div>
        ))}
      </div>
      {searching && (
        <SearchBox
          onClose={() => { setSearching(false); setPicker(null) }}
          onOpen={(p) => {
            setSearching(false)
            if (picker) { picker(p); setPicker(null) } else open(p)
          }}
        />
      )}
    </div>
  )
}
