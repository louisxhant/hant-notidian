/** Rebindable shortcuts. Pure helpers, shared by the main process and the renderer. */

export type Action = 'search' | 'bold' | 'italic' | 'underline' | 'strike' | 'code' | 'blockUp' | 'blockDown' | 'blockAdd'
export type Keymap = Record<Action, string>

export const ACTIONS: { id: Action; label: string }[] = [
  { id: 'search', label: 'Tìm kiếm' },
  { id: 'bold', label: 'In đậm' },
  { id: 'italic', label: 'In nghiêng' },
  { id: 'underline', label: 'Gạch chân' },
  { id: 'strike', label: 'Gạch ngang' },
  { id: 'code', label: 'Code nội dòng' },
  { id: 'blockUp', label: 'Đưa block lên' },
  { id: 'blockDown', label: 'Đưa block xuống' },
  { id: 'blockAdd', label: 'Thêm block bên dưới' }
]

/** "Mod" is Ctrl on Windows/Linux and Cmd on macOS. */
export const DEFAULT_KEYMAP: Keymap = { search: 'Mod-k', bold: 'Mod-b', italic: 'Mod-i', underline: 'Mod-u', strike: 'Mod-Shift-s', code: 'Mod-e', blockUp: 'Alt-Shift-ArrowUp', blockDown: 'Alt-Shift-ArrowDown', blockAdd: 'Alt-Shift-Enter' }

const NAMED = new Set(['Enter', 'Tab', 'Backspace', 'Delete', 'Space', 'Home', 'End', 'PageUp', 'PageDown', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Insert'])
const MODIFIER_KEYS = new Set(['Control', 'Shift', 'Alt', 'Meta', 'AltGraph', 'OS'])
/** Keys the editor or the OS already needs; binding them would break copy/paste/undo. */
const RESERVED = new Set(['Mod-c', 'Mod-x', 'Mod-v', 'Mod-a', 'Mod-z', 'Mod-y', 'Mod-Shift-z', 'Mod-w', 'Mod-q'])

const isFKey = (k: string) => /^F([1-9]|1[0-2])$/.test(k)

/** Canonical form "Mod-Alt-Shift-<key>", or null when the text is not a usable shortcut. */
export function normalizeKey(input: string): string | null {
  let modPart = ''
  let key0: string
  if (input === '-') key0 = '-'
  else if (input.endsWith('--')) { modPart = input.slice(0, -2); key0 = '-' }
  else {
    const i = input.lastIndexOf('-')
    modPart = i < 0 ? '' : input.slice(0, i)
    key0 = input.slice(i + 1)
  }
  const mods = new Set<string>((modPart ? modPart.split('-') : []).map((p) => (/^(ctrl|control|cmd|command|meta|mod)$/i.test(p) ? 'Mod' : /^(alt|option)$/i.test(p) ? 'Alt' : /^shift$/i.test(p) ? 'Shift' : '?')))
  if (mods.has('?') || !key0) return null
  const key = key0.length === 1 ? key0.toLowerCase() : isFKey(key0.toUpperCase()) ? key0.toUpperCase() : key0
  if (key.length > 1 && !NAMED.has(key) && !isFKey(key)) return null
  if (MODIFIER_KEYS.has(key)) return null
  if (!mods.has('Mod') && !mods.has('Alt') && !isFKey(key)) return null // plain typing must stay typing
  return [...['Mod', 'Alt', 'Shift'].filter((m) => mods.has(m)), key].join('-')
}

export function eventToKey(ev: { key: string; ctrlKey: boolean; metaKey: boolean; altKey: boolean; shiftKey: boolean }): string | null {
  if (MODIFIER_KEYS.has(ev.key)) return null
  const mods = [(ev.ctrlKey || ev.metaKey) && 'Mod', ev.altKey && 'Alt', ev.shiftKey && 'Shift'].filter(Boolean)
  return normalizeKey([...mods, ev.key === '-' ? '-' : ev.key === ' ' ? 'Space' : ev.key].join('-'))
}

export function reservedReason(key: string): string | null {
  if (/^Mod-[1-9]$/.test(key)) return 'Ctrl+1…9 dùng để chuyển workspace, không đổi được.'
  return RESERVED.has(key) ? 'Phím này dùng cho sao chép/dán/hoàn tác, không đổi được.' : null
}

/** Readable form: "Ctrl Shift S" (or "Cmd" on macOS). */
export function displayKey(key: string, mac = false): string {
  return key.split('-').map((p) => (p === 'Mod' ? (mac ? 'Cmd' : 'Ctrl') : p.length === 1 ? p.toUpperCase() : p)).join(' ')
}

/** Defaults overlaid with what the file holds; unusable or duplicate entries fall back to the default. */
export function sanitizeKeymap(input: unknown): Keymap {
  const raw = input && typeof input === 'object' ? (input as Record<string, unknown>) : {}
  const map = { ...DEFAULT_KEYMAP }
  const used = new Set<string>()
  const wanted: [Action, string][] = ACTIONS.map(({ id }) => [id, typeof raw[id] === 'string' ? normalizeKey(raw[id] as string) : null] as [Action, string | null]).filter((x): x is [Action, string] => !!x[1] && !reservedReason(x[1]))
  const override = new Map(wanted)
  for (const { id } of ACTIONS) {
    const k = override.get(id)
    if (k && !used.has(k)) { map[id] = k; used.add(k) }
  }
  // actions left on their default must not collide with an overridden one
  for (const { id } of ACTIONS) {
    if (override.get(id) === map[id]) continue
    if (used.has(map[id])) map[id] = ''
    used.add(map[id])
  }
  // "" is a choice too: the user took the key away from this action
  for (const { id } of ACTIONS) if (raw[id] === '') map[id] = ''
  return map
}

/** Another action already using `key` (not `action` itself). */
export function conflictOf(map: Keymap, action: Action, key: string): Action | null {
  return ACTIONS.find((a) => a.id !== action && map[a.id] === key)?.id ?? null
}

/** Give `key` to `action`; whoever had it gets the key `action` had. */
export function assignKey(map: Keymap, action: Action, key: string, swap: boolean): Keymap {
  const other = conflictOf(map, action, key)
  const next = { ...map, [action]: key }
  if (other) next[other] = swap ? map[action] : ''
  return next
}

/** Only what differs from the defaults, so the file stays small and new defaults still apply. */
export function overrides(map: Keymap): Partial<Keymap> {
  return Object.fromEntries(ACTIONS.filter(({ id }) => map[id] !== DEFAULT_KEYMAP[id]).map(({ id }) => [id, map[id]])) as Partial<Keymap>
}
