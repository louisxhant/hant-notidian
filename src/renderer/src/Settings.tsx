import { useEffect, useState } from 'react'
import type { WorkspaceConfig } from '../../main/config'
import type { SyncStatus } from '../../main/syncstatus'
import { tr, locale, LANGS, type Lang } from './i18n'
import { ACTIONS, DEFAULT_KEYMAP, eventToKey, reservedReason, conflictOf, assignKey, displayKey, type Action, type Keymap } from '../../main/keymap'
import { isWeb } from './webapi'

export type ContentFont = 'sans' | 'serif' | 'mono'
export type PageWidth = 'narrow' | 'normal' | 'wide' | 'full'
export interface Appearance { accent: string; theme: 'light' | 'dark' | 'system'; fontSize: number; font: ContentFont; width: PageWidth; compact: boolean }
export const DEFAULT_APPEARANCE: Appearance = { accent: '#5B3CC4', theme: 'light', fontSize: 14, font: 'sans', width: 'normal', compact: false }
const FONTS: Record<ContentFont, string> = { sans: "'Inter Variable', Inter, system-ui, sans-serif", serif: "Georgia, 'Times New Roman', serif", mono: "'JetBrains Mono', ui-monospace, monospace" }
const WIDTHS: Record<PageWidth, string> = { narrow: '640px', normal: '760px', wide: '960px', full: '100%' }
/** [colour on a light page, colour on a dark page]: the dark one must stay readable as link/text colour */
const ACCENTS: Record<string, string> = { '#5B3CC4': '#B9A6F5', '#2456B8': '#7BA2F0', '#1F1E1C': '#ECEBE8', '#0F766E': '#4FD1C5', '#B4531B': '#F0935A' }

export function loadAppearance(): Appearance {
  try {
    return { ...DEFAULT_APPEARANCE, ...JSON.parse(localStorage.getItem('appearance') ?? '{}') }
  } catch {
    return DEFAULT_APPEARANCE
  }
}

export const prefersDark = () => typeof matchMedia === 'function' && matchMedia('(prefers-color-scheme: dark)').matches

export function resolveTheme(a: Appearance, systemDark = prefersDark()): 'light' | 'dark' {
  return a.theme === 'system' ? (systemDark ? 'dark' : 'light') : a.theme
}

export function applyAppearance(a: Appearance, systemDark = prefersDark()): void {
  const r = document.documentElement
  const theme = resolveTheme(a, systemDark)
  r.style.setProperty('--accent', theme === 'dark' ? (ACCENTS[a.accent] ?? a.accent) : a.accent)
  r.style.setProperty('--fs', `${a.fontSize}px`)
  r.style.setProperty('--content-font', FONTS[a.font] ?? FONTS.sans)
  r.style.setProperty('--page-w', WIDTHS[a.width] ?? WIDTHS.normal)
  if (a.compact) r.dataset.compact = ''
  else delete r.dataset.compact
  r.dataset.theme = theme
}

/** Shortcuts that cannot be changed (typing, undo, links). */
const FIXED_SHORTCUTS: [string, string][] = [
  ['Mở menu chèn block', '/'],
  ['Mở liên kết hoặc [[trang]]', 'Ctrl + bấm'],
  ['Hoàn tác / Làm lại', 'Ctrl Z / Ctrl Shift Z']
]
const isMac = typeof navigator !== 'undefined' && /Mac/i.test(navigator.platform)

export type Tab = 'appearance' | 'editor' | 'sync' | 'shortcuts' | 'data'
const TABS: [Tab, string][] = [['appearance', 'Giao diện'], ['editor', 'Trình soạn thảo'], ['sync', 'Lưu trữ & đồng bộ'], ['shortcuts', 'Phím tắt'], ['data', 'Xuất / nhập dữ liệu']]

export function Settings({ initialTab, onMove, keymap, onKeymap, appearance, onAppearance, lang, onLang, onConfig, onDataChanged, onOpenConflicts }: {
  initialTab?: Tab
  onMove: () => void
  keymap: Keymap
  onKeymap: (k: Keymap) => void
  appearance: Appearance
  onAppearance: (a: Appearance) => void
  lang: Lang
  onLang: (l: Lang) => void
  onConfig: (c: WorkspaceConfig) => void
  onDataChanged: () => void
  onOpenConflicts: () => void
}) {
  const [tab, setTab] = useState<Tab>(initialTab ?? 'appearance')
  const [cfg, setCfg] = useState<WorkspaceConfig | null>(null)
  const [msg, setMsg] = useState('')
  const [sync, setSync] = useState<SyncStatus | null>(null)
  const [syncErr, setSyncErr] = useState('')
  const [capturing, setCapturing] = useState<Action | null>(null)
  const [clash, setClash] = useState<{ action: Action; key: string; other: Action } | null>(null)
  const [find, setFind] = useState('')
  const [prog, setProg] = useState<{ done: number; total: number; what: string } | null>(null)
  const [scopes, setScopes] = useState<{ value: string; label: string }[]>([])
  const [scope, setScope] = useState('workspace')
  const [snaps, setSnaps] = useState<{ name: string; at: number; size: number }[]>([])

  useEffect(() => { window.api.readConfig().then(setCfg) }, [])
  useEffect(() => {
    if (tab !== 'sync') return
    setSync(null); setSyncErr('')
    window.api.syncStatus().then(setSync, (e) => setSyncErr((e as Error).message))
  }, [tab])

  useEffect(() => {
    if (tab === 'data') {
      window.api.listPages().then((nodes: { name: string; path: string; isDir: boolean; children?: unknown[] }[]) => {
        const out: { value: string; label: string }[] = [{ value: 'workspace', label: tr('Toàn bộ workspace') }]
        const walk = (ns: typeof nodes, depth: number) => ns.forEach((n) => {
          out.push({ value: `${n.isDir ? 'folder' : 'page'}:${n.path}`, label: `${'— '.repeat(depth)}${n.isDir ? '📁 ' : ''}${n.name}` })
          if (n.children) walk(n.children as typeof nodes, depth + 1)
        })
        walk(nodes, 0)
        setScopes(out)
      }, () => undefined)
    }
    if (tab === 'data') window.api.listSnapshots().then(setSnaps, () => setSnaps([]))
  }, [tab])

  useEffect(() => window.api.onImportProgress(setProg), [])

  const saveCfg = async (patch: Partial<WorkspaceConfig>) => {
    try {
      const c = await window.api.writeConfig({ ...cfg!, ...patch })
      setCfg(c); onConfig(c); setMsg(tr('Đã lưu vào .workspace/config.json'))
    } catch (e) { setMsg((e as Error).message) }
  }

  const saveKeys = async (next: Keymap) => {
    try {
      onKeymap(await window.api.writeKeymap(next))
      setMsg(tr('Đã lưu vào .workspace/keymap.json'))
    } catch (e) { setMsg((e as Error).message) }
  }

  const onCapture = (action: Action, ev: React.KeyboardEvent) => {
    ev.preventDefault()
    ev.stopPropagation()
    if (ev.key === 'Escape') { setCapturing(null); setClash(null); return }
    const key = eventToKey(ev.nativeEvent)
    if (!key) return setMsg(tr('Cần giữ Ctrl (hoặc Alt) cùng một phím khác, hoặc dùng F1–F12.'))
    const why = reservedReason(key)
    if (why) return setMsg(tr(why))
    setMsg('')
    const other = conflictOf(keymap, action, key)
    if (other) { setClash({ action, key, other }); return }
    setCapturing(null)
    void saveKeys({ ...keymap, [action]: key })
  }

  const run = async (fn: () => Promise<string | null>) => {
    try { setMsg((await fn()) ?? ''); onDataChanged() } catch (e) { setMsg((e as Error).message) }
  }

  return (
    <div className="doc settings">
      <h1>{tr('Cài đặt')}</h1>
      <div role="tablist" aria-label={tr('Nhóm cài đặt')} className="tabs">
        {TABS.map(([id, label]) => (
          <button key={id} role="tab" aria-selected={tab === id} className={tab === id ? 'on' : ''} onClick={() => { setTab(id); setMsg('') }}>{tr(label)}</button>
        ))}
      </div>

      {tab === 'appearance' && (
        <section>
          <p>{tr('Giao diện lưu theo từng máy, không đồng bộ qua OneDrive.')}</p>
          <label>{tr('Ngôn ngữ giao diện')}{' '}
            <select value={lang} onChange={(e) => onLang(e.target.value as Lang)}>
              {LANGS.map((l) => <option key={l.id} value={l.id}>{l.label}</option>)}
            </select>
          </label>
          <fieldset>
            <legend>{tr('Màu nhấn')}</legend>
            {Object.keys(ACCENTS).map((c) => (
              <button key={c} aria-label={tr('Màu {color}', { color: c })} aria-pressed={appearance.accent === c} className="swatch" style={{ background: c, outline: appearance.accent === c ? '2px solid var(--text)' : 'none' }} onClick={() => onAppearance({ ...appearance, accent: c })} />
            ))}
          </fieldset>
          <label>{tr('Chế độ')}{' '}
            <select value={appearance.theme} onChange={(e) => onAppearance({ ...appearance, theme: e.target.value as Appearance['theme'] })}>
              <option value="light">{tr('Sáng')}</option>
              <option value="dark">{tr('Tối')}</option>
              <option value="system">{tr('Theo hệ thống')}</option>
            </select>
          </label>
          <label>{tr('Font nội dung')}{' '}
            <select value={appearance.font} onChange={(e) => onAppearance({ ...appearance, font: e.target.value as ContentFont })}>
              <option value="sans">Sans (Inter)</option>
              <option value="serif">Serif</option>
              <option value="mono">Mono (JetBrains Mono)</option>
            </select>
          </label>
          <label>{tr('Độ rộng trang')}{' '}
            <select value={appearance.width} onChange={(e) => onAppearance({ ...appearance, width: e.target.value as PageWidth })}>
              <option value="narrow">{tr('Hẹp')}</option>
              <option value="normal">{tr('Vừa')}</option>
              <option value="wide">{tr('Rộng')}</option>
              <option value="full">{tr('Tràn màn hình')}</option>
            </select>
          </label>
          <label><input type="checkbox" checked={appearance.compact} onChange={(e) => onAppearance({ ...appearance, compact: e.target.checked })} /> {tr('Thanh bên gọn')}</label>
          <label>{tr('Cỡ chữ ({n}px)', { n: appearance.fontSize })}{' '}
            <input type="range" min={12} max={20} value={appearance.fontSize} onChange={(e) => onAppearance({ ...appearance, fontSize: Number(e.target.value) })} />
          </label>
        </section>
      )}

      {tab === 'editor' && cfg && (
        <section>
          <p>{tr('Cài đặt chung của workspace, lưu trong .workspace/config.json nên mọi máy dùng chung.')}</p>
          <label>{tr('Kiểu liên kết trang')}{' '}
            <select value={cfg.linkStyle} onChange={(e) => saveCfg({ linkStyle: e.target.value as WorkspaceConfig['linkStyle'] })}>
              <option value="wiki">[[Wiki]]</option>
              <option value="markdown">[Markdown](link)</option>
            </select>
          </label>
          <label>{tr('Thư mục đính kèm')}{' '}
            <input defaultValue={cfg.attachments} onBlur={(e) => saveCfg({ attachments: e.target.value })} />
          </label>
          {([['markdownShortcuts', 'Phím tắt Markdown (gõ “# ”, “- ”, “1. ” thành khối)'], ['autoClose', 'Tự đóng ngoặc ( [ { và dấu nháy kép'], ['linkPreview', 'Xem trước đích của liên kết khi rê chuột'], ['spellcheck', 'Kiểm tra chính tả']] as const).map(([k, label]) => (
            <label key={k}><input type="checkbox" checked={cfg[k]} onChange={(e) => saveCfg({ [k]: e.target.checked })} /> {tr(label)}</label>
          ))}
          <p className="status">{tr('Các tuỳ chọn soạn thảo có hiệu lực khi mở lại trang.')}</p>
          <label>{tr('Tên file của trang và dòng database mới')}{' '}
            <select value={cfg.fileNaming} onChange={(e) => saveCfg({ fileNaming: e.target.value as WorkspaceConfig['fileNaming'] })}>
              <option value="title">{tr('Theo tiêu đề (dễ đọc trong Explorer)')}</option>
              <option value="id">{tr('Theo mã ngắn (tiêu đề lưu trong file)')}</option>
            </select>
          </label>
          <label>{tr('Mẫu trang mới ({title} = tiêu đề, {date} = ngày hôm nay)', { title: '{{title}}', date: '{{date}}' })}
            <textarea rows={4} defaultValue={cfg.pageTemplate} onBlur={(e) => saveCfg({ pageTemplate: e.target.value })} />
          </label>
          <label>{tr('Tự lưu sau khi ngừng gõ ({n} ms)', { n: cfg.saveDebounceMs })}{' '}
            <input type="range" min={300} max={10000} step={100} value={cfg.saveDebounceMs} onChange={(e) => setCfg({ ...cfg, saveDebounceMs: Number(e.target.value) })} onMouseUp={() => saveCfg({})} onKeyUp={() => saveCfg({})} />
          </label>
        </section>
      )}

      {tab === 'sync' && (
        <section>
          <p className="status">{tr('App theo dõi thư mục workspace khi đang mở và báo ngay khi OneDrive tạo xung đột, đưa tệp lên đám mây hoặc tải về, hoặc có trang bị máy khác sửa. App không gọi API của OneDrive nên không biết tiến độ tải lên.')}</p>
          {syncErr && <p role="alert">{syncErr}</p>}
          {!sync && !syncErr && <p>{tr('Đang kiểm tra…')}</p>}
          {sync && (
            <>
              <p><strong>{tr('Workspace:')}</strong> <code>{sync.root}</code></p>
              {!isWeb() && <p>
                {sync.oneDrive.inOneDrive
                  ? <>{tr('✓ Nằm trong OneDrive')} (<code>{sync.oneDrive.folder}</code>); {tr('OneDrive tự đồng bộ, app không gọi API của OneDrive.')}</>
                  : <>{tr('⚠ Thư mục này không nằm trong thư mục OneDrive nên sẽ không được đồng bộ lên đám mây.')}</>}
              </p>}
              {!isWeb() && <p><button onClick={onMove}>{tr('Di chuyển workspace…')}</button></p>}
              <p><strong>{tr('Chỉ mục tìm kiếm:')}</strong> <code>{sync.indexDir}</code> ({tr('cục bộ, không đồng bộ')}).</p>
              <p>
                <strong>{tr('Xung đột:')}</strong> {sync.conflicts === 0 ? tr('không có') : tr('{n} trang', { n: sync.conflicts })}{' '}
                {sync.conflicts > 0 && <button onClick={onOpenConflicts}>{tr('Xử lý ngay')}</button>}
              </p>
              <div>
                <strong>{tr('Đường dẫn quá dài (trên 240 ký tự, Windows giới hạn 260):')}</strong>{' '}
                {sync.longPaths.length === 0 ? tr('không có') : tr('{n} mục', { n: sync.longPaths.length })}
                <ul>{sync.longPaths.slice(0, 20).map((l) => <li key={l.path}><code>{l.path}</code> · {l.length}</li>)}</ul>
                {sync.longPaths.length > 0 && <p className="status">{tr('Rút ngắn tên thư mục/trang, hoặc bật “long path” của Windows.')}</p>}
              </div>
              <div>
                <strong>{tr('Tệp chỉ có trên đám mây (Files On-Demand):')}</strong>{' '}
                {sync.onlineOnly.length === 0 ? tr('không có') : tr('{n} tệp', { n: sync.onlineOnly.length })}
                <ul>{sync.onlineOnly.slice(0, 20).map((f) => <li key={f}><code>{f}</code></li>)}</ul>
                {sync.onlineOnly.length > 0 && <p className="status">{tr('Tìm kiếm không đọc được nội dung các tệp này. Chuột phải thư mục trong Explorer → “Luôn giữ trên thiết bị này”.')}</p>}
              </div>
            </>
          )}
        </section>
      )}

      {tab === 'shortcuts' && (
        <section>
          <p>{tr('Bấm “Đổi”, rồi nhấn tổ hợp phím mới (Esc để huỷ). Lưu trong .workspace/keymap.json nên mọi máy dùng chung.')}</p>
          <label>{tr('Tìm phím tắt')}{' '}
            <input aria-label={tr('Tìm phím tắt')} value={find} onChange={(e) => setFind(e.target.value)} placeholder={tr('tên thao tác hoặc phím')} />
          </label>
          <table>
            <thead><tr><th scope="col">{tr('Thao tác')}</th><th scope="col">{tr('Phím')}</th><th scope="col"><span className="sr">{tr('Đổi')}</span></th></tr></thead>
            <tbody>
              {ACTIONS.filter((a) => `${a.label} ${tr(a.label)} ${displayKey(keymap[a.id], isMac)}`.toLowerCase().includes(find.toLowerCase())).map((a) => (
                <tr key={a.id}>
                  <td>{tr(a.label)}</td>
                  <td>
                    {capturing === a.id
                      ? <input autoFocus readOnly aria-label={tr('Nhấn phím mới cho {name}', { name: tr(a.label) })} value={tr('Nhấn tổ hợp phím…')} onKeyDown={(e) => onCapture(a.id, e)} onBlur={() => { setCapturing(null); setClash(null) }} />
                      : keymap[a.id] ? <kbd>{displayKey(keymap[a.id], isMac)}</kbd> : <span className="status">{tr('(chưa gán)')}</span>}
                  </td>
                  <td>
                    <button onClick={() => { setCapturing(a.id); setClash(null); setMsg('') }}>{tr('Đổi')}</button>{' '}
                    {keymap[a.id] !== DEFAULT_KEYMAP[a.id] && <button onClick={() => void saveKeys(assignKey(keymap, a.id, DEFAULT_KEYMAP[a.id], false))}>{tr('Mặc định')}</button>}
                  </td>
                </tr>
              ))}
              {FIXED_SHORTCUTS.filter(([a, k]) => `${a} ${tr(a)} ${k}`.toLowerCase().includes(find.toLowerCase())).map(([a, k]) => <tr key={a}><td>{tr(a)}</td><td><kbd>{k}</kbd></td><td /></tr>)}
            </tbody>
          </table>
          {clash && (
            <div role="alert" className="clash">
              {(() => {
                const other = tr(ACTIONS.find((a) => a.id === clash.other)!.label)
                const action = tr(ACTIONS.find((a) => a.id === clash.action)!.label)
                const [before, after] = tr('{key} đang dùng cho “{other}”. Hoán đổi để “{action}” nhận phím này, còn “{other}” nhận phím cũ?', { key: '\u0000', other, action }).split('\u0000')
                return <>{before}<kbd>{displayKey(clash.key, isMac)}</kbd>{after}</>
              })()}{' '}
              <button onMouseDown={(e) => e.preventDefault()} onClick={() => { void saveKeys(assignKey(keymap, clash.action, clash.key, true)); setClash(null); setCapturing(null) }}>{tr('Hoán đổi')}</button>{' '}
              <button onMouseDown={(e) => e.preventDefault()} onClick={() => { setClash(null); setCapturing(null) }}>{tr('Giữ nguyên')}</button>
            </div>
          )}
          <button onClick={() => void saveKeys(DEFAULT_KEYMAP)}>{tr('Khôi phục mặc định')}</button>
        </section>
      )}

      {tab === 'data' && (
        <section>
          {!isWeb() && <>
          <p>{tr('Xuất sao chép toàn bộ trang và database ra một thư mục khác; nhập thư mục Markdown vào một thư mục con mới. Không bao giờ ghi đè file có sẵn.')}</p>
          <button onClick={() => run(async () => { const r = await window.api.exportData(); return r ? tr('Đã xuất {n} file vào {dest}', { n: r.files, dest: r.dest }) : null })}>{tr('Xuất workspace…')}</button>
          <button onClick={() => run(async () => { const r = await window.api.importData(); return r ? tr('Đã nhập {n} file vào thư mục “{folder}”', { n: r.files, folder: r.folder }) : null })}>{tr('Nhập thư mục Markdown…')}</button>
          </>}
          <h3>{tr('Nhập từ ứng dụng khác')}</h3>
          <p>{tr('Mọi thứ nhập vào một thư mục con mới “Nhập-…”, không ghi đè và không sửa nguồn. Notion: bỏ mã trong tên file, sửa lại liên kết và ảnh, bảng CSV thành database. Obsidian: giữ [[liên kết]] và frontmatter, đổi ![[ảnh]] sang Markdown.')}</p>
          {(isWeb() ? (['notion'] as const) : (['notion', 'obsidian'] as const)).map((k) => (
            <button key={k} disabled={!!prog && prog.done < prog.total} onClick={() => run(async () => {
              setProg(null)
              const r = await window.api.importFrom(k)
              setProg(null)
              if (!r) return null
              return tr('Đã nhập vào “{folder}”: {pages} trang, {assets} tệp, {databases} database, {rewritten} liên kết/ảnh được sửa.', { folder: r.folder, pages: r.pages, assets: r.assets, databases: r.databases, rewritten: r.rewritten }) + (r.warnings.length ? ' ' + tr('Cảnh báo: {list}', { list: r.warnings.join('; ') }) : '')
            })}>{k === 'notion' ? tr('Nhập Notion (.zip)…') : tr('Nhập Obsidian vault…')}</button>
          ))}
          {prog && prog.done < prog.total && <progress aria-label={tr('Tiến độ nhập')} value={prog.done} max={prog.total}>{prog.done}/{prog.total}</progress>}
          {prog && prog.done < prog.total && <p>{prog.done}/{prog.total} · <code>{prog.what}</code></p>}

          <h3>{tr('Xuất theo phạm vi')}</h3>
          <p>{tr('Chọn trang, thư mục hoặc cả workspace rồi chọn định dạng. Ảnh được nhúng vào HTML; liên kết [[ ]] thành chữ thường; Word chỉ giữ tiêu đề, danh sách, trích dẫn, code (ảnh thành chú thích).')}</p>
          <select aria-label={tr('Phạm vi xuất')} value={scope} onChange={(e) => setScope(e.target.value)}>
            {scopes.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
          </select>
          {([['pdf', 'PDF'], ['docx', 'Word (.docx)'], ['html', 'HTML'], ['md-zip', 'Markdown (.zip)'], ['csv', 'CSV (database)']] as const).map(([f, label]) => (
            <button key={f} onClick={() => run(async () => {
              const sc = scope === 'workspace' ? { kind: 'workspace' as const } : { kind: scope.split(':')[0] as 'page' | 'folder', rel: scope.slice(scope.indexOf(':') + 1) }
              const r = await window.api.exportAs(sc, f)
              return r ? tr('Đã lưu {file}', { file: r.file }) : null
            })}>{label}</button>
          ))}

          <h3>{tr('Snapshot hằng tuần')}</h3>
          <p>{tr('Mỗi tuần app tự nén workspace thành một file .zip lưu ngoài OneDrive (giữ 8 bản mới nhất, bỏ thùng rác). Khôi phục luôn ra thư mục mới cạnh workspace, không ghi đè bản đang dùng.')}</p>
          <button onClick={() => run(async () => { const r = await window.api.createSnapshot(); setSnaps(await window.api.listSnapshots()); return tr('Đã tạo {name}', { name: r.name }) })}>{tr('Tạo snapshot ngay')}</button>
          {!isWeb() && <button onClick={() => void window.api.revealSnapshots()}>{tr('Mở thư mục snapshot')}</button>}
          {snaps.length === 0 ? <p>{tr('Chưa có snapshot nào.')}</p> : (
            <ul>
              {snaps.map((s) => (
                <li key={s.name}>
                  <code>{s.name}</code> · {new Date(s.at).toLocaleString(locale())} · {(s.size / 1024).toFixed(0)} KB{' '}
                  {!isWeb() && <button onClick={() => run(async () => tr('Đã khôi phục vào {path}', { path: await window.api.restoreSnapshot(s.name) }))}>{tr('Khôi phục…')}</button>}
                </li>
              ))}
            </ul>
          )}
        </section>
      )}

      <p className="status" role="status">{msg}</p>
    </div>
  )
}
