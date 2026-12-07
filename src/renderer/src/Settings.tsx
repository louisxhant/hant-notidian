import { useEffect, useState } from 'react'
import type { WorkspaceConfig } from '../../main/config'

export interface Appearance { accent: string; theme: 'light' | 'dark'; fontSize: number }
export const DEFAULT_APPEARANCE: Appearance = { accent: '#2456B8', theme: 'light', fontSize: 14 }
const ACCENTS = ['#2456B8', '#1F1E1C', '#0F766E', '#B4531B']

export function loadAppearance(): Appearance {
  try {
    return { ...DEFAULT_APPEARANCE, ...JSON.parse(localStorage.getItem('appearance') ?? '{}') }
  } catch {
    return DEFAULT_APPEARANCE
  }
}

export function applyAppearance(a: Appearance): void {
  const r = document.documentElement
  r.style.setProperty('--accent', a.accent)
  r.style.setProperty('--fs', `${a.fontSize}px`)
  r.dataset.theme = a.theme
}

const SHORTCUTS: [string, string][] = [
  ['Tìm kiếm', 'Ctrl K'],
  ['In đậm', 'Ctrl B'],
  ['In nghiêng', 'Ctrl I'],
  ['Gạch ngang', 'Ctrl Shift S'],
  ['Code nội dòng', 'Ctrl E'],
  ['Mở menu chèn block', '/'],
  ['Mở liên kết hoặc [[trang]]', 'Ctrl + bấm'],
  ['Hoàn tác / Làm lại', 'Ctrl Z / Ctrl Shift Z']
]

type Tab = 'appearance' | 'editor' | 'shortcuts' | 'data'
const TABS: [Tab, string][] = [['appearance', 'Giao diện'], ['editor', 'Trình soạn thảo'], ['shortcuts', 'Phím tắt'], ['data', 'Xuất / nhập dữ liệu']]

export function Settings({ appearance, onAppearance, onConfig, onDataChanged }: {
  appearance: Appearance
  onAppearance: (a: Appearance) => void
  onConfig: (c: WorkspaceConfig) => void
  onDataChanged: () => void
}) {
  const [tab, setTab] = useState<Tab>('appearance')
  const [cfg, setCfg] = useState<WorkspaceConfig | null>(null)
  const [msg, setMsg] = useState('')

  useEffect(() => { window.api.readConfig().then(setCfg) }, [])

  const saveCfg = async (patch: Partial<WorkspaceConfig>) => {
    try {
      const c = await window.api.writeConfig({ ...cfg!, ...patch })
      setCfg(c); onConfig(c); setMsg('Đã lưu vào .workspace/config.json')
    } catch (e) { setMsg((e as Error).message) }
  }

  const run = async (fn: () => Promise<string | null>) => {
    try { setMsg((await fn()) ?? ''); onDataChanged() } catch (e) { setMsg((e as Error).message) }
  }

  return (
    <div className="doc settings">
      <h1>Cài đặt</h1>
      <div role="tablist" aria-label="Nhóm cài đặt" className="tabs">
        {TABS.map(([id, label]) => (
          <button key={id} role="tab" aria-selected={tab === id} className={tab === id ? 'on' : ''} onClick={() => { setTab(id); setMsg('') }}>{label}</button>
        ))}
      </div>

      {tab === 'appearance' && (
        <section>
          <p>Giao diện lưu theo từng máy, không đồng bộ qua OneDrive.</p>
          <fieldset>
            <legend>Màu nhấn</legend>
            {ACCENTS.map((c) => (
              <button key={c} aria-label={`Màu ${c}`} aria-pressed={appearance.accent === c} className="swatch" style={{ background: c, outline: appearance.accent === c ? '2px solid #1F1E1C' : 'none' }} onClick={() => onAppearance({ ...appearance, accent: c })} />
            ))}
          </fieldset>
          <label>Chế độ{' '}
            <select value={appearance.theme} onChange={(e) => onAppearance({ ...appearance, theme: e.target.value as Appearance['theme'] })}>
              <option value="light">Sáng</option>
              <option value="dark">Tối</option>
            </select>
          </label>
          <label>Cỡ chữ ({appearance.fontSize}px){' '}
            <input type="range" min={12} max={20} value={appearance.fontSize} onChange={(e) => onAppearance({ ...appearance, fontSize: Number(e.target.value) })} />
          </label>
        </section>
      )}

      {tab === 'editor' && cfg && (
        <section>
          <p>Cài đặt chung của workspace, lưu trong .workspace/config.json nên mọi máy dùng chung.</p>
          <label>Kiểu liên kết trang{' '}
            <select value={cfg.linkStyle} onChange={(e) => saveCfg({ linkStyle: e.target.value as WorkspaceConfig['linkStyle'] })}>
              <option value="wiki">[[Wiki]]</option>
              <option value="markdown">[Markdown](link)</option>
            </select>
          </label>
          <label>Thư mục đính kèm{' '}
            <input defaultValue={cfg.attachments} onBlur={(e) => saveCfg({ attachments: e.target.value })} />
          </label>
          <label>Tự lưu sau khi ngừng gõ ({cfg.saveDebounceMs} ms){' '}
            <input type="range" min={300} max={10000} step={100} value={cfg.saveDebounceMs} onChange={(e) => setCfg({ ...cfg, saveDebounceMs: Number(e.target.value) })} onMouseUp={() => saveCfg({})} onKeyUp={() => saveCfg({})} />
          </label>
        </section>
      )}

      {tab === 'shortcuts' && (
        <table>
          <thead><tr><th scope="col">Thao tác</th><th scope="col">Phím</th></tr></thead>
          <tbody>{SHORTCUTS.map(([a, k]) => <tr key={a}><td>{a}</td><td><kbd>{k}</kbd></td></tr>)}</tbody>
        </table>
      )}

      {tab === 'data' && (
        <section>
          <p>Xuất sao chép toàn bộ trang và database ra một thư mục khác; nhập thư mục Markdown vào một thư mục con mới. Không bao giờ ghi đè file có sẵn.</p>
          <button onClick={() => run(async () => { const r = await window.api.exportData(); return r ? `Đã xuất ${r.files} file vào ${r.dest}` : null })}>Xuất workspace…</button>
          <button onClick={() => run(async () => { const r = await window.api.importData(); return r ? `Đã nhập ${r.files} file vào thư mục “${r.folder}”` : null })}>Nhập thư mục Markdown…</button>
        </section>
      )}

      <p className="status" role="status">{msg}</p>
    </div>
  )
}
