import { useCallback, useEffect, useRef, useState } from 'react'
import type { Column } from '../../main/databases'
import { Editor, DEFAULT_OPTS, type EditorOpts, type OutlineItem } from './Editor'
import { HistoryPanel } from './HistoryPanel'
import { TocPanel } from './TocPanel'
import { BacklinksPanel } from './BacklinksPanel'
import type { Editor as TipTapEditor } from '@tiptap/react'
import { askText } from './AskText'
import { tr, setLang, loadLang, type Lang } from './i18n'
import { Settings, loadAppearance, applyAppearance, type Appearance } from './Settings'
import { SearchBox } from './SearchBox'
import { DatabaseView } from './DatabaseView'
import { ContextMenu, type MenuItem } from './ContextMenu'
import { FileTree, homeOf, type FileNode, type Target } from './FileTree'
import { TextFileView, type TextCtl } from './TextFileView'
import { IconPicker } from './IconPicker'
import { RowProps } from './RowProps'
import { ConflictPanel, type Conflict } from './ConflictPanel'
import { NewDatabase } from './NewDatabase'
import { TrashView } from './TrashView'
import { CommentsPanel } from './CommentsPanel'
import type { Thread } from '../../main/comments'
import { Onboarding, HkbSignIn, placeLabel, type Location } from './Onboarding'
import { Logo } from './Logo'
import { usePanel } from './panels'
import { describeSync, type Notice } from './syncNotice'
import { DiffView } from './DiffView'
import { isWeb } from './webapi'
import { dbChanged } from './dbEvents'
import { DEFAULT_KEYMAP, eventToKey, displayKey, type Keymap } from '../../main/keymap'

// key: the path it was opened under, kept across a rename; hkb: an HKB document (web), its version and read-only flag
interface Page { path: string; data: Record<string, unknown>; body: string; key?: string; hkb?: { version: string; readonly: boolean } }

const isMac = typeof navigator !== 'undefined' && /Mac/i.test(navigator.platform)

type View = 'page' | 'text' | 'db' | 'settings' | 'conflicts' | 'trash' | 'newdb' | 'onboarding'

const pickOpts = (c: EditorOpts): EditorOpts => ({ markdownShortcuts: c.markdownShortcuts, autoClose: c.autoClose, linkPreview: c.linkPreview, spellcheck: c.spellcheck })

export function App() {
  const web = isWeb()
  const [root, setRoot] = useState<string | null>(null)
  const rootNow = useRef(root)
  rootNow.current = root
  const [recent, setRecent] = useState<string[]>([])
  const [places, setPlaces] = useState<Location[]>([])
  const [oneDrives, setOneDrives] = useState<string[]>([])
  const [onboardMode, setOnboardMode] = useState<'add' | 'move'>('add')
  const [settingsTab, setSettingsTab] = useState<'appearance' | 'sync' | undefined>(undefined)
  const [settingsVisit, setSettingsVisit] = useState(0) // remounts Settings so a requested tab applies
  const [switcher, setSwitcher] = useState(false)
  const [tree, setTree] = useState<FileNode[]>([])
  const [openDirs, setOpenDirsState] = useState<Set<string>>(() => new Set()) // folders start collapsed
  const openRef = useRef<Set<string>>(openDirs) // what the next tree load reads: set at once, not at the next render
  const treeSeq = useRef(0)
  /** Change the open folders; a folder just opened has its contents loaded. */
  const setOpenDirs = (next: Set<string>) => {
    const added = [...next].some((d) => !openRef.current.has(d))
    openRef.current = next
    setOpenDirsState(next)
    if (added) void loadTree().catch(() => undefined)
  }
  const [textPath, setTextPath] = useState<string | null>(null) // open text file that is not a page
  const textCtl = useRef<TextCtl | null>(null)
  const [page, setPage] = useState<Page | null>(null)
  const [status, setStatus] = useState('')
  const [conflicts, setConflicts] = useState<Conflict[]>([])
  const [dbs, setDbs] = useState<{ path: string; name: string; icon?: string }[]>([])
  const [menu, setMenu] = useState<{ x: number; y: number; target: Target | null } | null>(null)
  const [iconFor, setIconFor] = useState<{ x: number; y: number; target: Target } | null>(null)
  const [dbIconTick, setDbIconTick] = useState(0) // bumps the database view after its icon changed
  const [view, setView] = useState<View>('page')
  const viewNow = useRef(view)
  viewNow.current = view
  const [appearance, setAppearance] = useState<Appearance>(loadAppearance)
  const [lang, setLangState] = useState<Lang>(loadLang)
  const changeLang = (l: Lang) => { setLang(l); setLangState(l) }
  const [debounceMs, setDebounceMs] = useState(1500)
  const [selection, setSelection] = useState('')
  const [outline, setOutline] = useState<OutlineItem[]>([])
  const [tiptap, setTiptap] = useState<TipTapEditor | null>(null)
  const [linkStyle, setLinkStyle] = useState<'wiki' | 'markdown'>('wiki')
  const [editorOpts, setEditorOpts] = useState<EditorOpts>(DEFAULT_OPTS)
  const [newDbFor, setNewDbFor] = useState<((dbPath: string, name: string) => void) | null>(null)
  const [picker, setPicker] = useState<((path: string) => void) | null>(null)
  const [showHistory, setShowHistory] = useState(false)
  const [inOneDrive, setInOneDrive] = useState<boolean | null>(null)
  const [searching, setSearching] = useState(false)
  const [openDb, setOpenDb] = useState<string | null>(null)
  const [threads, setThreads] = useState<Thread[]>([])
  const [me, setMe] = useState('')
  const [focusThread, setFocusThread] = useState<string | null>(null)
  const [compose, setCompose] = useState(0)
  const [showComments, setShowComments] = useState(() => localStorage.getItem('showComments') !== '0')
  const side = usePanel('panel.side', 260, 180, 480, 'right')
  const right = usePanel('panel.right', 300, 220, 560, 'left')
  const [fullWidth, setFullWidth] = useState(() => localStorage.getItem('fullWidth') === '1')
  // Ctrl+\ hides or shows the sidebar, like Notion
  useEffect(() => {
    const k = (e: KeyboardEvent) => { if ((e.ctrlKey || e.metaKey) && e.key === '\\') { e.preventDefault(); side.setOpen(!side.open) } }
    window.addEventListener('keydown', k)
    return () => window.removeEventListener('keydown', k)
  }, [side])
  const [keymap, setKeymap] = useState<Keymap>(DEFAULT_KEYMAP)
  const [notices, setNotices] = useState<(Notice & { id: number })[]>([])
  const noticeId = useRef(0)
  const pageRef = useRef<Page | null>(null)
  pageRef.current = page
  const timer = useRef<number | undefined>(undefined)
  const moving = useRef<string | null>(null) // path being renamed right now
  const renamed = useRef<{ from: string; to: string } | null>(null) // the last rename, for edits still queued under the old path
  const titleTimer = useRef<number | undefined>(undefined)
  const pending = useRef<{ path: string; data: Record<string, unknown>; md: string } | null>(null)

  /** The "Thư mục" tree, with the contents of the open folders only; an older answer never replaces a newer one. */
  const loadTree = useCallback(async (): Promise<FileNode[]> => {
    const seq = ++treeSeq.current
    const t = await window.api.listFiles([...openRef.current])
    if (seq === treeSeq.current) setTree(t)
    return t
  }, [])
  const refresh = useCallback(async (): Promise<FileNode[]> => {
    const t = await loadTree()
    setConflicts(await window.api.listConflicts())
    setDbs(await window.api.listDatabases())
    setInOneDrive((await window.api.oneDrive()).inOneDrive)
    return t
  }, [])

  /** Write a not-yet-saved edit right now (used before switching page or workspace). */
  const busy = useRef(false) // a rename or move runs: one at a time, and navigation waits
  // a workspace switch runs (hant-notidian#106): the text shown while it loads, null when none
  const [switching, setSwitching] = useState<string | null>(null)
  const switchingNow = useRef(false)
  const [switchSlow, setSwitchSlow] = useState(false) // loading takes over 15 s: the cover offers a reload
  // the main process has the new root and only the renderer is loading it: from here a reload is safe (before, a copy
  // or open still running in main would change root under a reloaded window that shows the old one)
  const [entering, setEntering] = useState(false)
  const enteringNow = useRef(false)
  const inFollow = useRef(false)
  const nav = useRef(0) // counts what the user opened (page, file, database, view): a late default must not replace it
  const writing = useRef<Promise<void>>(Promise.resolve())
  /** HKB documents (web, hant-notidian#86): the version each was last read or saved at, sent with the next save. */
  const hkbBase = useRef(new Map<string, string>())
  /** An HKB document HKB changed while it had an edit here: nothing is saved over it until the user chooses. */
  const [clash, setClash] = useState<{ path: string; hkb: string | null; mine: string } | null>(null) // hkb null: not read yet
  const clashRef = useRef(clash)
  /** The text the open page's editor shows, as last read or saved: what a live reload compares HKB's text with. */
  const shown = useRef<{ path: string; body: string } | null>(null)
  const saves = useRef(0) // counts saves started: a live reload that a save overtook is dropped
  clashRef.current = clash
  // a page opened or reloaded: its editor starts from this text
  useEffect(() => { shown.current = page ? { path: page.path, body: page.body } : null }, [page?.path, page?.key])
  const flush = useCallback(async () => {
    await textCtl.current?.flush()
    window.clearTimeout(timer.current)
    // a save still running (started by the debounce timer) must land before a rename/move or a switch goes ahead
    await writing.current
    const p = pending.current
    // while a rename or move runs, hold the edit: it is saved afterwards, under the page's new path if it moved
    const m = moving.current
    // (any page: one that links to what is moving gets its links rewritten on disk meanwhile, and this text, saved
    // now, would bring the old links back; afterwards it gets the same rewrite through relinkPending)
    if (p && m) return
    // nothing left to save here, but another flush may have just taken the edit and still be writing it: wait for
    // that write too, so a caller that goes on (a switch, a row change after beforeChange) never overtakes it
    if (!p) { await writing.current; return }
    pending.current = null
    // an edit queued under a path that was just renamed belongs to the page's new path
    const r = renamed.current
    if (p && r) {
      if (p.path === r.from || p.path.startsWith(`${r.from}/`)) p.path = r.to + p.path.slice(r.from.length)
      // the files got their links rewritten by the rename; this text, typed meanwhile, gets the same
      p.md = await window.api.relinkPending(r.from, r.to, p.path, p.md).catch(() => p.md)
    }
    if (p) {
      // an HKB document whose clash is not settled: the edit waits for the user's choice
      if (clashRef.current?.path === p.path) { pending.current = p; throw new Error(tr('HKB vừa có bản mới của trang này: chọn giữ bản nào ở thanh phía trên.')) }
      saves.current++
      const w = window.api.writePage(p.path, p.data, p.md, hkbBase.current.get(p.path))
      writing.current = w.then(() => undefined, () => undefined)
      try {
        const r = await w
        if (r && r.hkb) hkbBase.current.set(p.path, r.hkb.version)
        if (pageRef.current?.path === p.path) shown.current = { path: p.path, body: p.md }
      } catch (e) {
        if (!String((e as Error).message).includes('HKB_CHANGED')) throw e
        // HKB holds another version: keep the edit, show both, overwrite nothing
        if (!pending.current) pending.current = p
        const now = await window.api.readPage(p.path).catch(() => null)
        setClash({ path: p.path, hkb: now?.body ?? null, mine: pending.current.md })
        throw new Error(tr('HKB vừa có bản mới của trang này: chọn giữ bản nào ở thanh phía trên.'))
      }
    }
  }, [])

  const loadPlaces = async () => {
    setRecent(await window.api.recentWorkspaces())
    setPlaces(await window.api.workspaceLocations())
    setOneDrives(await window.api.oneDriveFolders())
  }
  const enter = async (r: string) => {
    const cfg = await window.api.readConfig()
    setDebounceMs(cfg.saveDebounceMs)
    setLinkStyle(cfg.linkStyle)
    setEditorOpts(pickOpts(cfg))
    setKeymap(await window.api.readKeymap())
    setRoot(r)
    setNotices([])
    setPage(null)
    setOpenDb(null)
    setTextPath(null)
    setOpenDirs(new Set())
    setView('page')
    setSwitcher(false)
    await loadPlaces()
    const since = nav.current
    await openHome(await refresh(), since)
  }
  /**
   * Save the old workspace's pending edits, then hold the open text file while the root changes: nothing typed now may
   * be saved into the next workspace. `pick` gives the workspace to enter (null: none, the text file is editable again).
   */
  const leaveFor = async (pick: () => Promise<string | null>, name?: string, working?: string) => {
    // a move or rename still running belongs to this workspace: its edits and links must land here, not in the next one
    if (busy.current) throw new Error(tr('Đang di chuyển hoặc đổi tên: đợi xong rồi làm tiếp'))
    if (switchingNow.current) throw new Error(tr('Đang mở workspace: đợi xong rồi làm tiếp'))
    // from here until the next workspace is loaded, the old tree, databases and page are still on screen, and the main
    // process may already have the new root (choose, move and create open it inside `pick`): a cover blocks them from
    // the start (hant-notidian#106). The folder dialog is modal to the app window (main passes it as the parent).
    switchingNow.current = true
    // focus leaves the old page now, before flush(): no IME text can reach its editor under the cover, and the
    // onBlur saves this fires (row title, property) go out before the switch, still to the old root
    ;(document.activeElement as HTMLElement | null)?.blur?.()
    try {
      setSwitching(name !== undefined ? tr('Đang mở workspace {name}…', { name }) : working ?? tr('Đang mở workspace…'))
      await flush()
      // a row title or property saved on that blur sends its write only after its own flush (beforeChange): let it go
      // out now, before the main process changes root
      await new Promise((ok) => window.setTimeout(ok, 0))
      textCtl.current?.pause()
      let r: string | null = null
      try { r = await pick() } finally { if (!r) textCtl.current?.moved('', null) }
      if (r) {
        setSwitching(tr('Đang mở workspace {name}…', { name: name ?? r }))
        enteringNow.current = true
        setEntering(true)
        await enter(r)
      }
      return r
    } finally {
      switchingNow.current = false
      enteringNow.current = false
      setEntering(false)
      setSwitching(null)
    }
  }
  const choose = () => leaveFor(() => window.api.chooseWorkspace()).then(() => undefined, (e: Error) => setStatus(e.message))
  /** The workspace as the switcher shows it (an HKB by its address, a folder by its full path), for the loading cover. */
  const labelOf = (ws: string) => {
    const p = places.find((x) => x.path.toLowerCase() === ws.toLowerCase())
    return p?.hkb ? `HKB · ${placeLabel(p).detail}` : ws
  }
  const switchTo = async (ws: string) => {
    // a second switch (menu, Ctrl+1…9, removing the open HKB) while one loads is not run: say so
    if (switchingNow.current) { setStatus(tr('Đang mở workspace: đợi xong rồi làm tiếp')); return }
    try {
      await leaveFor(() => window.api.openWorkspace(ws), labelOf(ws))
    } catch (e) {
      setStatus((e as Error).message)
    }
  }
  // set while the open page is a row of a database (path of that database)
  const [rowDb, setRowDb] = useState<string | null>(null)
  /** A workspace with an index.md at its root opens on it; otherwise nothing is opened, as before. */
  /** index.md at the root, unless the user opened something else while the workspace was loading. */
  const openHome = async (t: FileNode[], since: number) => {
    if (nav.current !== since) return
    const home = homeOf(t)
    if (home) await open(home).catch(() => undefined)
  }
  const open = async (p: string, db: string | null = null) => {
    if (busy.current && !inFollow.current) { setStatus(tr('Đang di chuyển hoặc đổi tên: đợi xong rồi làm tiếp')); return }
    nav.current++
    await flush()
    setTextPath(null)
    setOutline([])
    const read = await window.api.readPage(p)
    if (read.hkb) hkbBase.current.set(read.path, read.hkb.version)
    // an HKB document keyed by its version: opened again at a newer one, the editor shows that text, never the older
    // text under the newer version (a save would then overwrite HKB's change unseen)
    setPage(read.hkb ? { ...read, key: `${read.path}@${read.hkb.version}` } : read)
    // reopening a row of the same database (version restore, reload after a sync) keeps the row header
    setRowDb((cur) => db ?? (cur && p.startsWith(`${cur}/`) && !p.slice(cur.length + 1).includes('/') ? cur : null))
    setOpenDb(null)
    setView('page')
    setStatus('')
  }
  const openDatabase = async (path: string) => {
    if (busy.current && !inFollow.current) { setStatus(tr('Đang di chuyển hoặc đổi tên: đợi xong rồi làm tiếp')); return }
    nav.current++
    await flush()
    setPage(null)
    setTextPath(null)
    setOpenDb(path)
    setView('db')
  }
  const addWorkspace = async () => {
    if (busy.current) { setStatus(tr('Đang di chuyển hoặc đổi tên: đợi xong rồi làm tiếp')); return }
    await flush()
    setTextPath(null)
    setSwitcher(false)
    setOnboardMode('add')
    setStatus('')
    await loadPlaces()
    setPage(null)
    setOpenDb(null)
    setView('onboarding')
  }
  const forget = async (ws: string) => {
    const leaving = !!root && ws.toLowerCase() === root.toLowerCase() && !!here?.hkb
    // an edit still waiting goes to HKB before the sign-in (and HKB/) goes
    if (leaving) {
      if (busy.current) { setStatus(tr('Đang di chuyển hoặc đổi tên: đợi xong rồi làm tiếp')); return }
      try { await flush() } catch (e) { setStatus((e as Error).message); return }
    }
    await window.api.removeWorkspace(ws)
    await loadPlaces()
    // the open HKB was removed (and signed out): go to another workspace, or to the add screen
    if (leaving) {
      const next = (await window.api.workspaceLocations()).find((p) => p.path.toLowerCase() !== ws.toLowerCase())
      if (next) await switchTo(next.path)
      else await addWorkspace()
    }
  }
  const moveWorkspace = async (parent?: string) => {
    try {
      const r = await leaveFor(() => window.api.moveWorkspace(parent), undefined, tr('Đang sao chép workspace…'))
      if (r) { setStatus(tr('Đã sao chép workspace sang {path}. Bản cũ vẫn còn nguyên.', { path: r })) }
    } catch (e) {
      setStatus((e as Error).message)
    }
  }
  /** The host of an HKB address as typed (how the switcher shows it, without scheme or path); the text itself if unparsable. */
  const hostOf = (url: string) => {
    const t = url.trim()
    try { return new URL(t.includes('://') ? t : `https://${t}`).host } catch { return t }
  }
  /** Sign in to the HKB at this address, then open its workspace (hant-notidian#104); the error goes to the form. */
  const addHkb = async (url: string) => {
    // the browser wait (minutes) happens first, with nothing paused; only the switch itself leaves this workspace
    const ws = await window.api.hkbAdd(url)
    await loadPlaces() // it is in the switcher already
    // the owner went on elsewhere meanwhile: no switch under their hands, they open it from the switcher (on the
    // first-run screen, with no workspace yet, there is nowhere else to be)
    if (rootNow.current && viewNow.current !== 'onboarding') { setStatus(tr('Đã thêm HKB vào danh sách workspace.')); return }
    try {
      // `places` here is from before the sign-in: a new HKB is not in it yet, so name it by the address typed
      await leaveFor(() => window.api.openWorkspace(ws), `HKB · ${hostOf(url)}`)
    } catch (e) {
      setStatus((e as Error).message)
      throw e
    }
  }
  const hkbChanged = () => { void refresh(); void loadTree().catch(() => undefined) }
  const createWorkspace = async (parent: string, name: string) => {
    try {
      await leaveFor(() => window.api.createWorkspace(parent, name))
    } catch (e) {
      setStatus((e as Error).message)
    }
  }
  const go = async (v: View) => {
    if (busy.current && !inFollow.current) { setStatus(tr('Đang di chuyển hoặc đổi tên: đợi xong rồi làm tiếp')); return }
    nav.current++
    await flush()
    setPage(null)
    setTextPath(null)
    setOpenDb(null)
    setView(v)
  }
  const createDb = async (name: string, columns: Column[], display: 'page' | 'inline' = 'page') => {
    const path = await window.api.createDatabase({ name, columns, display })
    await refresh()
    await openDatabase(path)
  }
  const newPage = async (folder = '') => {
    const name = (await askText(tr('Tên trang mới')))?.trim()
    if (!name) return
    const rel = folder ? `${folder}/${name}.md` : `${name}.md`
    try {
      const made = await window.api.createPage(rel)
      if (folder) reveal(folder)
      await refresh()
      await open(made)
    } catch (e) {
      setStatus((e as Error).message)
    }
  }
  /** Open a file of the "Thư mục" section: pages in the editor, other text in the text editor, the rest with the system/browser viewer. */
  const openText = async (p: string) => {
    if (busy.current && !inFollow.current) { setStatus(tr('Đang di chuyển hoặc đổi tên: đợi xong rồi làm tiếp')); return }
    nav.current++
    await flush()
    setPage(null)
    setOpenDb(null)
    setTextPath(p)
    setView('text')
    setStatus('')
  }
  // a type the desktop app does not hand to other programs is shown in Explorer instead
  const openExternal = (p: string) => {
    window.api.openFile(p).catch((e) => {
      setStatus(errText(e))
      if (!web) window.api.reveal(p).catch(() => undefined)
    })
  }
  const openNode = (n: FileNode) => {
    // act: a failure (unsaved text that cannot be saved) is shown instead of the click doing nothing
    if (n.kind === 'page') void act(() => open(n.path))
    // text, or a file with no extension (README, LICENSE…): the text view checks and offers the system app otherwise
    else if (n.kind === 'text' || !/\.[^./]+$/.test(n.name)) void act(() => openText(n.path))
    else openExternal(n.path)
  }
  const toggleDir = (dir: string, open?: boolean) => {
    const next = new Set(openRef.current)
    if (open ?? !next.has(dir)) next.add(dir)
    else next.delete(dir)
    setOpenDirs(next)
  }
  /** Open a folder and every folder above it (after creating something inside it). */
  const reveal = (dir: string) => {
    const next = new Set(openRef.current)
    const parts = dir.split('/').filter(Boolean)
    for (let i = 1; i <= parts.length; i++) next.add(parts.slice(0, i).join('/'))
    setOpenDirs(next)
  }
  /** Show a file or folder in the sidebar (from a page's link): its folders open, the item scrolled to and highlighted. */
  const [flash, setFlash] = useState<string | null>(null)
  const flashTimer = useRef<number | undefined>(undefined)
  const revealItem = (path: string) => {
    const parent = path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : ''
    if (parent) reveal(parent)
    setFlash(path)
    window.clearTimeout(flashTimer.current)
    flashTimer.current = window.setTimeout(() => setFlash(null), 2500)
  }
  const deletePage = async () => {
    if (!page || !window.confirm(tr('Chuyển “{path}” vào thùng rác?', { path: page.path }))) return
    window.clearTimeout(timer.current)
    pending.current = null
    await window.api.deletePage(page.path)
    setPage(null)
    await refresh()
  }

  // ---- sidebar right-click menu, rename, icons ----
  const showMenu = (e: React.MouseEvent, target: Target | null) => {
    e.preventDefault()
    e.stopPropagation()
    setMenu({ x: e.clientX, y: e.clientY, target })
  }
  // IPC errors arrive as "Error invoking remote method 'x': Error: <message>"; show only the message
  const errText = (err: unknown) => (err as Error).message.replace(/^Error invoking remote method '[^']+': (?:Error: )?/, '')
  const act = async (fn: () => Promise<unknown>) => {
    try { await fn() } catch (err) { setStatus(errText(err)) }
  }
  /** After a rename or move from `from` to `to`: whatever was open there stays open under its new path. */
  const follow = async (from: string, to: string, shown: string | null) => {
    const under = (p: string) => p === from || p.startsWith(`${from}/`)
    const moved = (p: string) => to + p.slice(from.length)
    setOpenDirs(new Set([...openRef.current].map((d) => (under(d) ? moved(d) : d))))
    // what is open takes its new path at once, before anything that can fail or take long: an edit typed from now on
    // is saved there, never at the old path (which would bring the file back)
    let reopen: (() => Promise<void>) | null = null
    if (openDb && under(openDb)) { const n = moved(openDb); setOpenDb(n); reopen = () => openDatabase(n) }
    else if (page && under(page.path)) {
      const n = moved(page.path)
      const db = rowDb && under(rowDb) ? moved(rowDb) : rowDb
      setPage((p) => (p ? { ...p, path: n, key: p.key ?? p.path } : p))
      reopen = () => open(n, db)
    } else if (textPath && under(textPath)) {
      const next = moved(textPath)
      // renamed to .md: it is a page now, edited in the page editor; the text view, frozen, holds nothing unsaved and
      // stays frozen until it is gone
      if (next.endsWith('.md')) reopen = () => open(next)
      else {
        // the text view takes the new path before it is remounted there: typing resumes, saved at the new path
        textCtl.current?.moved(from, to)
        setTextPath(next)
      }
    }
    // a failed refresh (network, a folder that cannot be read) leaves the tree as it was, not the open page behind
    try { await refresh() } catch (e) { setStatus(errText(e)) }
    inFollow.current = true // these opens are the move's own, not the user's: let them through while it runs
    try {
      if (reopen) await reopen()
      else if (page && shown !== null && (await window.api.readPage(page.path)).body !== shown) { setPage(null); await open(page.path, rowDb) } // its links were rewritten
    } finally { inFollow.current = false }
  }
  /**
   * One rename or move at a time, start to end: what is open stays put while it runs (navigation waits for it), a
   * held edit follows the new path even when refreshing afterwards fails.
   */
  const relocate = async (from: string, run: () => Promise<string>, after?: (to: string) => void) => {
    if (busy.current) { setStatus(tr('Đang di chuyển hoặc đổi tên: đợi xong rồi làm tiếp')); return }
    busy.current = true
    try {
      await flush()
      const shown = page ? (await window.api.readPage(page.path)).body : null
      moving.current = from
      let to: string | null = null
      try {
        try {
          // what the text view still holds (typed while the flush above was writing) is saved where the file is now,
          // while it is still a text file (renamed to .md it could no longer be saved as text)
          await textCtl.current?.freeze()
          to = await run()
          renamed.current = { from, to } // edits typed during or just after it follow the page
        } finally {
          moving.current = null
          if (!to) textCtl.current?.moved(from, null) // it failed: the text file is editable again where it is
        }
        after?.(to)
        await follow(from, to, shown)
      } finally {
        if (to) textCtl.current?.moved(from, to)
        // whatever failed (the move itself, or refreshing after it): an edit held meanwhile is saved now, under the new
        // path with links rewritten when it moved; then a new page at the old name keeps its own path
        try { await flush() } catch (e) { if (to) throw e } finally { renamed.current = null }
      }
    } finally {
      busy.current = false
    }
  }
  /** Drag and drop in the "Thư mục" section. */
  const copyTo = (from: string, toDir: string) => act(async () => {
    const to = await window.api.copyEntry(from, toDir)
    await refresh()
    if (toDir) reveal(toDir)
    setStatus(tr('Đã sao chép thành “{path}”', { path: to }))
  })
  const moveTo = (from: string, toDir: string) => act(() => relocate(from, () => window.api.moveEntry(from, toDir), () => { if (toDir) reveal(toDir) }))
  const copyPath = (rel: string, full: boolean) => act(async () => {
    const text = full && !web ? `${root}${root?.includes('\\') ? '\\' : '/'}${rel.split('/').join(root?.includes('\\') ? '\\' : '/')}` : rel
    await navigator.clipboard.writeText(text)
    setStatus(tr('Đã sao chép: {path}', { path: text }))
  })
  const newFile = (folder: string) => act(async () => {
    const name = (await askText(tr('Tên tệp mới (kèm đuôi, ví dụ ghi-chu.txt)')))?.trim()
    if (!name) return
    // no extension: a new page, as "+ Trang mới"
    if (!/\.[^./]+$/.test(name) || /\.md$/i.test(name)) {
      const made = await window.api.createPage(folder ? `${folder}/${name.replace(/\.md$/i, '')}.md` : `${name.replace(/\.md$/i, '')}.md`)
      if (folder) reveal(folder)
      await refresh()
      await open(made)
      return
    }
    const made = await window.api.createFile(folder ? `${folder}/${name}` : name)
    if (folder) reveal(folder)
    const t = await refresh()
    const find = (ns: FileNode[]): FileNode | undefined => ns.reduce<FileNode | undefined>((hit, n) => hit ?? (n.path === made ? n : n.children ? find(n.children) : undefined), undefined)
    const node = find(t)
    if (node) openNode(node)
  })
  /** Rename keeps the open page/database open under its new path. */
  const renameTarget = (t: Target) => act(async () => {
    if (busy.current) { setStatus(tr('Đang di chuyển hoặc đổi tên: đợi xong rồi làm tiếp')); return }
    const name = (await askText(tr('Tên mới'), t.name))?.trim()
    if (!name || name === t.name) return
    await relocate(t.path, () => (t.kind === 'db' ? window.api.renameDatabase(t.path, name) : window.api.renameEntry(t.path, name)))
  })
  const setIcon = (t: Target, icon: string) => act(async () => {
    await flush()
    if (t.kind === 'db') await window.api.setDatabaseIcon(t.path, icon)
    else await window.api.setPageIcon(t.path, icon)
    await refresh()
    if (page?.path === t.path) setPage(await window.api.readPage(t.path))
    if (t.kind === 'db' && openDb === t.path) setDbIconTick((n) => n + 1)
    // a row page's icon shows in the lists of its database
    if (t.kind !== 'db' && t.path.includes('/')) dbChanged(t.path.slice(0, t.path.lastIndexOf('/')))
  })
  const trashTarget = (t: Target) => act(async () => {
    if (busy.current) { setStatus(tr('Đang di chuyển hoặc đổi tên: đợi xong rồi làm tiếp')); return }
    if (t.kind === 'db') {
      if (!window.confirm(tr('Chuyển database “{name}” và mọi dòng của nó vào thùng rác?', { name: t.name }))) return
      if (page && page.path.startsWith(`${t.path}/`)) { window.clearTimeout(timer.current); pending.current = null; setPage(null); setRowDb(null) }
      await writing.current
      await window.api.deleteDatabase(t.path)
      if (openDb === t.path) { setOpenDb(null); setView('page') }
    } else {
      if (!window.confirm(tr('Chuyển “{path}” vào thùng rác?', { path: t.path }))) return
      if (page && (page.path === t.path || page.path.startsWith(`${t.path}/`))) { window.clearTimeout(timer.current); pending.current = null; setPage(null); setRowDb(null) }
      if (openDb && openDb.startsWith(`${t.path}/`)) { setOpenDb(null); setView('page') }
      if (textPath && (textPath === t.path || textPath.startsWith(`${t.path}/`))) {
        textCtl.current?.discard()
        await textCtl.current?.flush() // nothing left to save: waits for a write still running, so the file is not brought back
        setTextPath(null); setView('page')
      }
      await writing.current // a page save still running must not bring the page back after it went to the trash
      await window.api.deletePage(t.path)
    }
    await refresh()
  })
  const newFolder = (parent: string) => act(async () => {
    const name = (await askText(tr('Tên thư mục mới')))?.trim()
    if (!name) return
    await window.api.createFolder(parent ? `${parent}/${name}` : name)
    if (parent) reveal(parent)
    await refresh()
  })
  const menuItems = (t: Target | null): MenuItem[] => {
    if (!t) return [
      { label: tr('+ Trang mới'), onClick: () => void newPage() },
      { label: tr('+ Tệp mới…'), onClick: () => void newFile('') },
      { label: tr('+ Thư mục mới'), onClick: () => void newFolder('') },
      { label: tr('+ Database mới'), onClick: () => void go('newdb') }
    ]
    const iconItem = { label: tr('Đổi icon…'), onClick: () => setIconFor({ x: menu?.x ?? 200, y: menu?.y ?? 200, target: t }) }
    const pathItems: MenuItem[] = [
      { label: tr('Sao chép đường dẫn'), onClick: () => void copyPath(t.path, true) },
      ...(web ? [] : [{ label: tr('Sao chép đường dẫn tương đối'), onClick: () => void copyPath(t.path, false) }])
    ]
    if (t.kind === 'folder') return [
      { label: openDirs.has(t.path) ? tr('Thu gọn') : tr('Mở rộng'), onClick: () => toggleDir(t.path) },
      { label: tr('+ Trang mới trong thư mục'), onClick: () => void newPage(t.path), separator: true },
      { label: tr('+ Tệp mới…'), onClick: () => void newFile(t.path) },
      { label: tr('+ Thư mục con'), onClick: () => void newFolder(t.path) },
      { label: tr('Đổi tên…'), onClick: () => void renameTarget(t), separator: true },
      ...pathItems,
      ...(web ? [] : [{ label: tr('Mở trong Explorer'), onClick: () => void window.api.reveal(t.path) }]),
      { label: tr('Chuyển vào thùng rác'), onClick: () => void trashTarget(t), danger: true, separator: true }
    ]
    if (t.kind === 'db') return [
      { label: tr('Mở'), onClick: () => void openDatabase(t.path) },
      { label: tr('Đổi tên…'), onClick: () => void renameTarget(t), separator: true },
      iconItem,
      ...(web ? [] : [{ label: tr('Mở thư mục'), onClick: () => void window.api.revealDatabase(t.path) }]),
      { label: tr('Chuyển vào thùng rác'), onClick: () => void trashTarget(t), danger: true, separator: true }
    ]
    if (t.kind === 'file') return [
      { label: tr('Mở'), onClick: () => openNode({ name: t.name, path: t.path, isDir: false, kind: t.text ? 'text' : 'file' }) },
      ...(t.text || !/\.[^./]+$/.test(t.name) ? [{ label: tr('Mở bằng ứng dụng mặc định'), onClick: () => openExternal(t.path) }] : []),
      { label: tr('Đổi tên…'), onClick: () => void renameTarget(t), separator: true },
      ...pathItems,
      ...(web ? [] : [{ label: tr('Mở trong Explorer'), onClick: () => void window.api.reveal(t.path) }]),
      { label: tr('Chuyển vào thùng rác'), onClick: () => void trashTarget(t), danger: true, separator: true }
    ]
    return [
      { label: tr('Mở'), onClick: () => void open(t.path) },
      { label: tr('Đổi tên…'), onClick: () => void renameTarget(t), separator: true },
      iconItem,
      { label: tr('Nhân bản'), onClick: () => void act(async () => { await flush(); const to = await window.api.duplicatePage(t.path); await refresh(); await open(to) }) },
      ...pathItems,
      ...(web ? [] : [{ label: tr('Mở trong Explorer'), onClick: () => void window.api.reveal(t.path) }]),
      { label: tr('Chuyển vào thùng rác'), onClick: () => void trashTarget(t), danger: true, separator: true }
    ]
  }

  /** An HKB document changed in HKB while open here with nothing unsaved: take HKB's text (hant-notidian#86). */
  const liveReload = async (path: string) => {
    const started = saves.current
    await writing.current
    if (pending.current || pageRef.current?.path !== path) return
    const read = await window.api.readPage(path).catch((e: Error) => e)
    // typing may have started, a save run, or another page been opened, while HKB answered
    if (pending.current || saves.current !== started || pageRef.current?.path !== path) return
    if (read instanceof Error) { setStatus(tr('Lỗi đọc: {error}', { error: read.message })); return }
    if (read.hkb) hkbBase.current.set(path, read.hkb.version)
    if (shown.current?.path === path && read.body === shown.current.body) return // the editor shows this text already
    shown.current = { path, body: read.body }
    setPage({ ...read, key: `${path}@${read.hkb?.version ?? Date.now()}` }) // a new key: the editor shows the new text
  }
  /** HKB changed a document again while its clash is open: the bar compares with what HKB holds now. */
  const refreshClash = async (path: string) => {
    const read = await window.api.readPage(path).catch(() => null)
    if (read) setClash((cur) => (cur?.path === path ? { ...cur, hkb: read.body } : cur))
  }
  /** The clash on an HKB document settled: take HKB's version, or save this one over it. */
  const settleClash = async (keep: 'hkb' | 'mine') => {
    const c = clashRef.current
    if (!c) return
    setNotices((l) => l.filter((x) => x.path !== c.path)) // "HKB updated it": answered by this choice
    const read = await window.api.readPage(c.path)
    if (keep === 'hkb') {
      if (pending.current?.path === c.path) { window.clearTimeout(timer.current); pending.current = null }
      setClash(null)
      if (read.hkb) hkbBase.current.set(c.path, read.hkb.version)
      if (pageRef.current?.path === c.path) { shown.current = { path: c.path, body: read.body }; setPage({ ...read, key: `${c.path}@${read.hkb?.version ?? Date.now()}` }) }
      return
    }
    // HKB changed it again since the bar showed it, or the bar could not show it yet: overwrite only what the owner has seen
    if (c.hkb === null || read.body !== c.hkb) {
      setClash((cur) => (cur?.path === c.path ? { ...cur, hkb: read.body } : cur)) // typing meanwhile, or a choice made, stays
      throw new Error(c.hkb === null ? tr('Đã đọc được bản HKB: xem chỗ khác nhau rồi chọn.') : tr('HKB lại vừa đổi trang này: xem lại chỗ khác nhau rồi chọn.'))
    }
    // over the version HKB holds now: what changed there since is replaced by this text (HKB keeps it in its history)
    if (read.hkb) hkbBase.current.set(c.path, read.hkb.version)
    if (!pending.current) pending.current = { path: c.path, data: {}, md: c.mine }
    setClash(null)
    clashRef.current = null
    await flush()
    setStatus(tr('Đã lưu vào HKB'))
  }

  /** Load the version another machine wrote; edits typed since the notice must not be saved over it. */
  const reload = (path: string) => {
    // the page with an open clash stays: its edit is saved nowhere else
    if (clashRef.current) { setStatus(tr('HKB vừa có bản mới của trang này: chọn giữ bản nào ở thanh phía trên.')); return }
    if (pending.current?.path === path) {
      if (!window.confirm(tr('Bạn có chỗ chưa lưu. Tải lại sẽ bỏ phần đó và lấy bản từ máy khác. Tiếp tục?'))) return
      window.clearTimeout(timer.current)
      pending.current = null
    }
    setNotices([])
    setPage(null)
    void open(path)
  }

  // Autosave after typing stops (atomic write in main process)
  /** A while after the title stops changing, rename the file to match it (Notion keeps them as one). */
  const followTitle = useCallback((path: string) => {
    window.clearTimeout(titleTimer.current)
    titleTimer.current = window.setTimeout(async () => {
      if (pending.current || busy.current) return // still typing, or a move runs: the next save tries again
      try {
        const r = await window.api.syncTitle(path)
        if (r.taken) setStatus(tr('Đã có trang cùng tên, giữ tên file cũ'))
        if (!r.renamed) return
        const cur = (pending as typeof pending).current // typing may have started while the rename ran
        if (cur?.path === path) pending.current = { ...cur, path: r.path }
        setPage((p) => (p && p.path === path ? { ...p, path: r.path, key: p.key ?? path } : p))
        await refresh()
      } catch { /* the page stays under its old name */ }
    }, 1500)
  }, [refresh])
  useEffect(() => () => window.clearTimeout(titleTimer.current), [])

  const onChange = useCallback(
    (md: string) => {
      if (!page || page.hkb?.readonly) return
      setStatus(tr('Đang soạn…'))
      window.clearTimeout(timer.current)
      pending.current = { path: page.path, data: page.data, md }
      if (clashRef.current?.path === page.path) setClash({ ...clashRef.current, mine: md }) // the bar's diff follows the typing
      timer.current = window.setTimeout(async () => {
        try {
          await flush()
          setStatus(tr('Đã lưu vào ổ đĩa'))
          if (!rowDb) followTitle(page.path)
        } catch (e) {
          setStatus(tr('Lỗi lưu: {error}', { error: (e as Error).message }))
        }
      }, debounceMs)
    },
    [page, debounceMs, flush, rowDb, followTitle]
  )

  useEffect(() => () => window.clearTimeout(timer.current), [])
  // OneDrive changes noticed while the app is open: refresh the lists and tell the user
  useEffect(() => {
    if (!root) return
    let queued: number | undefined // a bulk import raises one event per file: refresh once after them
    let treeQueued: number | undefined
    const off = window.api.onSyncEvent((e) => {
      textCtl.current?.changed() // the open text file may be among the changes: reloaded when nothing is unsaved
      if (e.kind === 'files-changed') {
        // a photo or a PDF came or went: the tree only, not the conflicts, databases and OneDrive status
        window.clearTimeout(treeQueued)
        treeQueued = window.setTimeout(() => void loadTree().catch(() => undefined), 500)
        return
      }
      // HKB changed the open document and nothing here is unsaved: show HKB's text at once
      if (e.kind === 'page-changed' && e.live && e.path === pageRef.current?.path) {
        if (clashRef.current?.path === e.path) void refreshClash(e.path)
        else if (pending.current === null && !clashRef.current) void liveReload(e.path)
      }
      const n = describeSync(e, pageRef.current?.path ?? null, pending.current !== null)
      window.clearTimeout(queued)
      queued = window.setTimeout(() => void refresh(), 500)
      if (!n) return
      const id = ++noticeId.current
      setNotices((l) => [...l.slice(-3), { ...n, id }])
      window.setTimeout(() => setNotices((l) => l.filter((x) => x.id !== id)), n.warn ? 20000 : 8000)
    })
    return () => { window.clearTimeout(queued); window.clearTimeout(treeQueued); off() }
  }, [root, refresh, loadTree])
  useEffect(() => { window.api.whoami().then(setMe, () => undefined) }, [])
  useEffect(() => {
    setThreads([]); setFocusThread(null)
    let stale = false // a slow answer for the previous page must not land on this one
    if (page) window.api.listThreads(page.path).then((t) => { if (!stale) setThreads(t) }, () => undefined)
    return () => { stale = true }
  }, [root, page?.path])

  useEffect(() => {
    window.api.currentWorkspace().then(async (r) => {
      await loadPlaces()
      if (!r) return
      setRoot(r)
      const cfg = await window.api.readConfig()
      setDebounceMs(cfg.saveDebounceMs)
      setLinkStyle(cfg.linkStyle)
      setEditorOpts(pickOpts(cfg))
      setKeymap(await window.api.readKeymap())
      const since = nav.current
      await openHome(await refresh(), since)
    })
  }, [refresh]) // eslint-disable-line react-hooks/exhaustive-deps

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
      if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && /^[1-9]$/.test(e.key) && places[Number(e.key) - 1]) {
        e.preventDefault()
        void switchTo(places[Number(e.key) - 1].path)
        return
      }
      if (keymap.search && eventToKey(e) === keymap.search) {
        e.preventDefault()
        setSearching((s) => !s)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [keymap.search, places])  // eslint-disable-line react-hooks/exhaustive-deps

  // while a workspace loads, no key reaches the old page, tree or shortcuts (the cover takes the mouse)
  useEffect(() => {
    if (switching === null) return
    // focus already left the page in leaveFor. No key reaches the app; Alt+F4 still closes it. Once main has the new
    // root (entering), F5 / Ctrl+R reload the window (it has no menu, so nothing else would): a way out if loading
    // never ends. The reload button, shown after 15 s of loading, takes Enter / Space (not Tab: it is the only thing
    // to focus on the cover, and Tab would move focus to the old page under it).
    const stop = (e: KeyboardEvent) => {
      const k = e.key.toLowerCase()
      const onButton = (e.target as HTMLElement | null)?.classList?.contains('switchreload') && ['enter', ' '].includes(k)
      const reload = k === 'f5' || ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && k === 'r')
      if (!(e.altKey && k === 'f4') && !onButton) e.preventDefault()
      e.stopImmediatePropagation()
      if (reload && !e.repeat && enteringNow.current) window.location.reload()
    }
    window.addEventListener('keydown', stop, true)
    return () => window.removeEventListener('keydown', stop, true)
  }, [switching !== null])  // eslint-disable-line react-hooks/exhaustive-deps
  // 15 s of loading, counted once main has the new root (a folder dialog or a copy does not count)
  useEffect(() => {
    if (!entering) return
    const slow = window.setTimeout(() => setSwitchSlow(true), 15000)
    return () => { window.clearTimeout(slow); setSwitchSlow(false) }
  }, [entering])

  const switchCover = switching !== null && (
    <div className="overlay switching">
      <div className="switchbox">
        <span className="spinner" aria-hidden="true" />
        <span role="status" aria-live="polite">{switching}</span>
        {switchSlow && <button className="switchreload" autoFocus onClick={() => window.location.reload()}>{tr('Tải lại')}</button>}
      </div>
    </div>
  )

  if (!root)
    return (
      <>
        {switchCover}
        <Onboarding mode="first" recent={places} oneDrive={oneDrives} onChoose={choose} onOpen={switchTo} onCreate={createWorkspace} onAddHkb={web ? undefined : addHkb} />
        {status && <p role="alert" className="status" style={{ textAlign: 'center' }}>{status}</p>}
      </>
    )

  const pageIcon = page && (
                <button className={'pageicon' + (typeof page.data['icon'] === 'string' && page.data['icon'] ? '' : ' noicon')} aria-label={tr('Đổi icon')}
                  onClick={(e) => setIconFor({ x: e.clientX, y: e.clientY + 12, target: { kind: 'page', path: page.path, name: page.path, icon: typeof page.data['icon'] === 'string' ? page.data['icon'] : undefined } })}>
                  {typeof page.data['icon'] === 'string' && page.data['icon'] ? page.data['icon'] : tr('☺ Thêm icon')}
                </button>
  )
  const here = places.find((p) => p.path.toLowerCase() === root.toLowerCase())
  const { name: wsName, detail: wsDetail } = placeLabel(here ?? { path: root, inOneDrive: false })

  return (
    <div className="app">
      {switchCover}
      {side.open && <nav className="side" style={{ width: side.width }} aria-label={tr('Điều hướng workspace')}>
        <button className="ghost panelclose" title={`${tr('Ẩn thanh bên')} (Ctrl+\\)`} aria-label={`${tr('Ẩn thanh bên')} (Ctrl+\\)`} onClick={() => side.setOpen(false)}>«</button>
        <div className="switcher">
          <button className="wsbtn" aria-haspopup="menu" aria-expanded={switcher} onClick={() => setSwitcher(!switcher)}>
            <span aria-hidden="true"><Logo size={28} /></span>
            <span className="wsname"><strong>{wsName}</strong><span className="ws">{wsDetail}</span></span>
            <span aria-hidden="true">⇅</span>
          </button>
          {switcher && (
            <div role="menu" className="menu" aria-label={tr('Chuyển workspace')}>
              {!web && places.map((r, i) => (
                <div key={r.path} className="wsrow">
                  <button role="menuitem" onClick={() => switchTo(r.path)} title={r.hkb ?? r.path}>
                    {r.path.toLowerCase() === root.toLowerCase() ? '✓ ' : ''}{r.hkb ? `HKB · ${placeLabel(r).detail}` : r.path}
                    <span className="status">{r.hkb ? '' : ` · ${r.inOneDrive ? 'OneDrive' : tr('chỉ trên máy này')}`}{i < 9 ? ` · Ctrl ${i + 1}` : ''}</span>
                  </button>
                  {r.path.toLowerCase() !== root.toLowerCase() && <button role="menuitem" aria-label={tr('Gỡ {path} khỏi danh sách (không xoá file)', { path: r.path })} title={tr('Gỡ khỏi danh sách (không xoá file)')} onClick={() => forget(r.path)}>✕</button>}
                </div>
              ))}
              {!web && <button role="menuitem" onClick={addWorkspace}>{tr('+ Thêm / mở workspace…')}</button>}
              <button role="menuitem" onClick={() => { setSwitcher(false); setSettingsTab('sync'); setSettingsVisit((v) => v + 1); void go('settings') }}>{tr('Lưu trữ & đồng bộ')}</button>
              {!web && !here?.hkb && <button role="menuitem" onClick={() => { setSwitcher(false); void window.api.revealWorkspace() }}>{tr('Mở trong Explorer')}</button>}
              {!web && here?.hkb && <button role="menuitem" onClick={() => { setSwitcher(false); void window.api.hkbLogout().then(hkbChanged, (e: Error) => setStatus(e.message)) }}>{tr('Ngắt kết nối HKB')}</button>}
              {!web && <button role="menuitem" onClick={() => forget(root).then(() => setSwitcher(false))}>{here?.hkb ? tr('Gỡ HKB khỏi danh sách (đăng xuất)') : tr('Gỡ khỏi danh sách (không xoá file)')}</button>}
            </div>
          )}
        </div>
        {!web && here?.hkb && <HkbSignIn key={root} onChanged={hkbChanged} />}
        <button onClick={() => setSearching(true)}>{tr('Tìm kiếm')} <span style={{ float: 'right', color: 'var(--muted)' }}>{keymap.search ? displayKey(keymap.search, isMac) : ''}</span></button>
        <button onClick={() => void newPage()}>{tr('+ Trang mới')}</button>
        <button onClick={() => void act(() => go('newdb'))}>{tr('+ Database mới')}</button>
        {conflicts.length > 0 && (
          <button className="warnbtn" onClick={() => act(() => go('conflicts'))}>
            {tr('⚠ {n} xung đột cần xử lý', { n: conflicts.length })}
          </button>
        )}
        <button onClick={() => void refresh()}>{tr('Làm mới')}</button>
        {dbs.length > 0 && <div className="ws">{tr('Database')}</div>}
        {dbs.map((d) => (
          <button key={d.path} className={'node' + (d.path === openDb ? ' active' : '')} onClick={() => void act(() => openDatabase(d.path))}
            onContextMenu={(e) => showMenu(e, { kind: 'db', path: d.path, name: d.name, icon: d.icon })}>
            <span className="nodeicon" aria-hidden="true">{d.icon ?? '▦'}</span>{d.name}
          </button>
        ))}
        <FileTree nodes={tree} active={page?.path ?? textPath} openDirs={openDirs} onToggle={toggleDir} onOpen={openNode} onMenu={showMenu} onMove={(from, to) => void moveTo(from, to)} onCopy={(from, to) => void copyTo(from, to)} flash={flash} />
        <div className="side-gap" onContextMenu={(e) => showMenu(e, null)} />
        <div style={{ marginTop: 'auto' }} className="side-foot">
          {!web && !here?.hkb && inOneDrive !== null && (
            <div className="syncline" role="status">{inOneDrive ? tr('✓ Trong thư mục OneDrive') : tr('⚠ Không nằm trong OneDrive')}</div>
          )}
          <button onClick={() => void act(() => go('trash'))}>{tr('Thùng rác')}</button>
          <button onClick={() => { setSettingsTab(undefined); void act(() => go('settings')) }}>{tr('Cài đặt')}</button>
        </div>
      </nav>}
      {side.open && <div className="resizer" role="separator" aria-orientation="vertical" aria-label={tr('Kéo để đổi độ rộng')} title={tr('Kéo để đổi độ rộng, bấm đúp để về mặc định')} aria-valuenow={side.width} aria-valuemin={side.min} aria-valuemax={side.max} tabIndex={0} onPointerDown={side.startDrag} onKeyDown={side.onKey} onDoubleClick={side.reset} />}
      <main className="main">
        {!side.open && <button className="ghost panelopen" title={`${tr('Hiện thanh bên')} (Ctrl+\\)`} aria-label={`${tr('Hiện thanh bên')} (Ctrl+\\)`} onClick={() => side.setOpen(true)}>»</button>}
        {view === 'settings' ? (
          <Settings key={settingsVisit} initialTab={settingsTab} onMove={async () => { setOnboardMode('move'); setStatus(''); await loadPlaces(); setView('onboarding') }} keymap={keymap} onKeymap={setKeymap} appearance={appearance} onAppearance={setAppearance} lang={lang} onLang={changeLang} onConfig={(c) => { setDebounceMs(c.saveDebounceMs); setLinkStyle(c.linkStyle); setEditorOpts(pickOpts(c)) }} onDataChanged={refresh} onOpenConflicts={() => act(() => go('conflicts'))} />
        ) : view === 'onboarding' ? (
          <>
          {status && <p role="alert" className="status">{status}</p>}
          <Onboarding
            mode={onboardMode}
            recent={places}
            oneDrive={oneDrives}
            current={root}
            onChoose={() => (onboardMode === 'move' ? void moveWorkspace() : void choose())}
            onOpen={switchTo}
            onCreate={(parent, name) => (onboardMode === 'move' ? void moveWorkspace(parent) : void createWorkspace(parent, name))}
            onCancel={() => setView('page')}
            onAddHkb={web || onboardMode === 'move' ? undefined : addHkb}
          />
          </>
        ) : view === 'conflicts' ? (
          <ConflictPanel conflicts={conflicts} onDone={refresh} />
        ) : view === 'newdb' ? (
          <NewDatabase onCreate={createDb} onCancel={() => setView('page')} onImported={async (p) => { await refresh(); await openDatabase(p) }} />
        ) : view === 'trash' ? (
          <TrashView onChanged={refresh} />
        ) : view === 'text' && textPath ? (
          <>
            <TextFileView key={textPath} path={textPath} debounceMs={debounceMs} register={(c) => { textCtl.current = c }} onOpenExternal={() => openExternal(textPath)} />
            {status && <p role="alert" className="status">{status}</p>}
          </>
        ) : view === 'db' && openDb ? (
          <DatabaseView key={`${openDb}#${dbIconTick}`} path={openDb} onIcon={(x, y, icon) => setIconFor({ x, y, target: { kind: 'db', path: openDb, name: openDb, icon } })} onDeleted={() => { setOpenDb(null); setView('page'); void refresh() }} onOpenRow={(id) => void open(`${openDb}/${id}.md`, openDb)} />
        ) : page ? (
          <div className="pagewrap">
            <div className={fullWidth ? 'doc full' : 'doc'}>
              <div className="pagebar">
                <span className="status" role="status">{status}</span>
                {/* an HKB document has no comments, versions or icon here, and is not deleted from Notes (hant-notidian#86) */}
                {!page.hkb && <>
                  <button aria-pressed={showComments} onClick={() => { const v = !showComments; setShowComments(v); localStorage.setItem('showComments', v ? '1' : '0') }}>
                    {tr('Bình luận ({open} mở · {done} xong)', { open: threads.filter((t) => !t.resolved).length, done: threads.filter((t) => t.resolved).length })}
                  </button>
                  <button onClick={() => setShowHistory(true)}>{tr('Lịch sử phiên bản')}</button>
                  {!web && <button onClick={() => window.api.reveal(page.path)}>{tr('Mở trong Explorer')}</button>}
                  <button onClick={deletePage}>{tr('Xoá trang')}</button>
                </>}
                <button aria-pressed={fullWidth} title={tr('Toàn chiều rộng')} onClick={() => { setFullWidth(!fullWidth); localStorage.setItem('fullWidth', fullWidth ? '0' : '1') }}>{fullWidth ? '⇥⇤' : '⇤⇥'}</button>
                <button aria-pressed={right.open} title={right.open ? tr('Ẩn panel bên phải') : tr('Hiện panel bên phải')} aria-label={right.open ? tr('Ẩn panel bên phải') : tr('Hiện panel bên phải')} onClick={() => right.setOpen(!right.open)}>{right.open ? '⇥' : '⇤'}</button>
              </div>
              {!rowDb && !page.hkb && pageIcon}
              {rowDb && <RowProps key={rowDb} db={rowDb} icon={page.hkb ? undefined : pageIcon} id={page.path.split('/').pop()!.replace(/\.md$/, '')} beforeChange={flush} onBack={() => void openDatabase(rowDb)} onRenamed={(id) => { const to = `${rowDb}/${id}.md`; if (pending.current?.path === page.path) pending.current = { ...pending.current, path: to }; void open(to, rowDb) }} />}
              {page.hkb?.readonly && <p className="notice-bar">{tr('Chỉ đọc: HKB tự ghi tài liệu này (log_session).')}</p>}
              {clash?.path === page.path && (
                <div className="notice-bar warn hkb-clash" role="alert">
                  <p>{tr('HKB vừa có bản mới của trang này trong khi bạn đang sửa. Chưa có gì bị ghi đè.')}</p>
                  <button onClick={() => void act(() => settleClash('hkb'))}>{tr('Lấy bản HKB (bỏ chỗ sửa)')}</button>
                  <button onClick={() => void act(() => settleClash('mine'))}>{tr('Ghi đè bằng bản của tôi')}</button>
                  <details>
                    <summary>{tr('Xem chỗ khác nhau')}</summary>
                    {clash.hkb === null ? <p>{tr('Chưa đọc được bản HKB: bấm “Ghi đè” để đọc lại rồi xem.')}</p> : <DiffView a={clash.hkb} b={clash.mine} onlyA={tr('chỉ có ở bản HKB')} onlyB={tr('chỉ có ở bản của bạn')} rest={tr('mở trang trên HKB để xem hết')} />}
                  </details>
                </div>
              )}
              <Editor key={page.key ?? page.path} initial={page.body} pagePath={page.path} readOnly={!!page.hkb?.readonly} linkStyle={linkStyle} opts={editorOpts} keymap={keymap} onNewDatabase={(insert) => setNewDbFor(() => insert)} onOpenDatabase={openDatabase} onReveal={revealItem} threads={threads} onThread={(id) => { setFocusThread(id); setShowComments(true) }} onComment={() => { setShowComments(true); localStorage.setItem('showComments', '1'); setCompose((n) => n + 1) }} onNavigate={open} onPickPage={(insert) => { setPicker(() => insert); setSearching(true) }} onMessage={setStatus} onChange={onChange} onSelect={setSelection} onOutline={setOutline} onEditor={setTiptap} />
            </div>
            {right.open && <div className="resizer" role="separator" aria-orientation="vertical" aria-label={tr('Kéo để đổi độ rộng')} title={tr('Kéo để đổi độ rộng, bấm đúp để về mặc định')} aria-valuenow={right.width} aria-valuemin={right.min} aria-valuemax={right.max} tabIndex={0} onPointerDown={right.startDrag} onKeyDown={right.onKey} onDoubleClick={right.reset} />}
            {right.open && <div className="rightcol" style={{ width: right.width }}>
              <TocPanel items={outline} onJump={(pos) => tiptap?.chain().focus().setTextSelection(pos + 1).scrollIntoView().run()} />
              <BacklinksPanel key={'b' + page.path} page={page.path} onOpen={open} />
              {showComments && !page.hkb && <CommentsPanel key={page.path} page={page.path} selection={selection} threads={threads} onThreads={(t) => { if (pageRef.current?.path === page.path) setThreads(t) }} me={me} focusId={focusThread} composeSignal={compose} />}
            </div>}
          </div>
        ) : (
          <div className="doc status">{tr('Chọn một trang ở thanh bên hoặc tạo trang mới.')} {status}</div>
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
      {newDbFor && (
        <div className="overlay" role="dialog" aria-modal="true" aria-label={tr('Tạo database')}>
          <div className="history">
            <NewDatabase
              onCancel={() => setNewDbFor(null)}
              onImported={async (path) => { newDbFor(path, path.split('/').pop() ?? path); setNewDbFor(null); await refresh() }}
              onCreate={async (name, cols, display) => {
                const path = await window.api.createDatabase({ name, columns: cols, display })
                newDbFor(path, name)
                setNewDbFor(null)
                await refresh()
              }}
            />
          </div>
        </div>
      )}
      <div className="toasts" role="status" aria-live="polite">
        {notices.map((n) => (
          <div key={n.id} className={'toast' + (n.warn ? ' warn' : '')}>
            <span>{n.text}</span>
            {n.action === 'conflicts' && <button onClick={() => { setNotices([]); void act(() => go('conflicts')) }}>Xem</button>}
            {n.action === 'settings' && <button onClick={() => { setNotices([]); setSettingsTab('sync'); setSettingsVisit((v) => v + 1); void go('settings') }}>{tr('Mở cài đặt')}</button>}
            {n.action === 'reload' && <button onClick={() => reload(n.path!)}>{tr('Tải lại')}</button>}
            <button aria-label={tr('Đóng thông báo')} onClick={() => setNotices((l) => l.filter((x) => x.id !== n.id))}>✕</button>
          </div>
        ))}
      </div>
      {menu && <ContextMenu x={menu.x} y={menu.y} items={menuItems(menu.target)} onClose={() => setMenu(null)} />}
      {iconFor && <IconPicker x={iconFor.x} y={iconFor.y} current={iconFor.target.icon} onPick={(i) => void setIcon(iconFor.target, i)} onClose={() => setIconFor(null)} />}
      {searching && (
        <SearchBox
          onClose={() => { setSearching(false); setPicker(null) }}
          pagesOnly={!!picker}
          onOpen={(p, kind) => {
            setSearching(false)
            if (picker) { picker(p); setPicker(null) } else if (kind === 'db') void act(() => openDatabase(p))
            else void act(() => open(p))
          }}
        />
      )}
    </div>
  )
}
