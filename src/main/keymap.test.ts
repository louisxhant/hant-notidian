import { describe, it, expect } from 'vitest'
import { mkdtempSync, readFileSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { normalizeKey, eventToKey, sanitizeKeymap, conflictOf, assignKey, overrides, displayKey, reservedReason, DEFAULT_KEYMAP } from './keymap'
import { readKeymap, writeKeymap } from './keymapStore'

const ev = (key: string, m: Partial<{ ctrlKey: boolean; metaKey: boolean; altKey: boolean; shiftKey: boolean }> = {}) => ({ key, ctrlKey: false, metaKey: false, altKey: false, shiftKey: false, ...m })

describe('normalizeKey', () => {
  it('writes modifiers in a fixed order and lowercases letters', () => {
    expect(normalizeKey('shift-ctrl-S')).toBe('Mod-Shift-s')
    expect(normalizeKey('Cmd-Alt-k')).toBe('Mod-Alt-k')
    expect(normalizeKey('Mod-/')).toBe('Mod-/')
    expect(normalizeKey('Mod--')).toBe('Mod--')
    expect(normalizeKey('f5')).toBe('F5')
  })
  it('rejects plain typing, modifier-only and unknown keys', () => {
    expect(normalizeKey('k')).toBeNull()
    expect(normalizeKey('Shift-k')).toBeNull()
    expect(normalizeKey('Mod-Shift')).toBeNull()
    expect(normalizeKey('Mod-Banana')).toBeNull()
    expect(normalizeKey('')).toBeNull()
  })
})

describe('eventToKey', () => {
  it('turns keyboard events into the same canonical text', () => {
    expect(eventToKey(ev('S', { ctrlKey: true, shiftKey: true }))).toBe('Mod-Shift-s')
    expect(eventToKey(ev('k', { metaKey: true }))).toBe('Mod-k')
    expect(eventToKey(ev(' ', { ctrlKey: true }))).toBe('Mod-Space')
    expect(eventToKey(ev('Control', { ctrlKey: true }))).toBeNull()
    expect(eventToKey(ev('a'))).toBeNull()
  })
  it('knows reserved keys', () => {
    expect(reservedReason('Mod-c')).toMatch(/sao chép/)
    expect(reservedReason('Mod-b')).toBeNull()
  })
})

describe('keymap', () => {
  it('falls back to defaults for junk, duplicates and reserved keys', () => {
    expect(sanitizeKeymap(null)).toEqual(DEFAULT_KEYMAP)
    expect(sanitizeKeymap({ bold: 'x', italic: 'Mod-c' })).toEqual(DEFAULT_KEYMAP)
    const m = sanitizeKeymap({ bold: 'Mod-Shift-b', italic: 'Mod-Shift-b' })
    expect(m.bold).toBe('Mod-Shift-b')
    expect(m.italic).toBe(DEFAULT_KEYMAP.italic)
  })
  it('an override cannot leave two actions on one key', () => {
    const m = sanitizeKeymap({ bold: 'Mod-i' }) // italic still has Mod-i by default
    expect(m.bold).toBe('Mod-i')
    expect(m.italic).toBe('')
  })
  it('detects conflicts and swaps', () => {
    expect(conflictOf(DEFAULT_KEYMAP, 'bold', 'Mod-i')).toBe('italic')
    expect(conflictOf(DEFAULT_KEYMAP, 'bold', 'Mod-b')).toBeNull()
    const swapped = assignKey(DEFAULT_KEYMAP, 'bold', 'Mod-i', true)
    expect(swapped.bold).toBe('Mod-i')
    expect(swapped.italic).toBe('Mod-b')
    const freed = assignKey(DEFAULT_KEYMAP, 'bold', 'Mod-i', false)
    expect(freed.italic).toBe('')
  })
  it('stores only the differences and shows readable names', () => {
    expect(overrides(DEFAULT_KEYMAP)).toEqual({})
    expect(overrides({ ...DEFAULT_KEYMAP, bold: 'Mod-Alt-b' })).toEqual({ bold: 'Mod-Alt-b' })
    expect(displayKey('Mod-Shift-s')).toBe('Ctrl Shift S')
    expect(displayKey('Mod-k', true)).toBe('Cmd K')
  })
})

describe('keymap file', () => {
  it('lives in .workspace/keymap.json and round trips', async () => {
    const root = mkdtempSync(join(tmpdir(), 'km-'))
    expect(await readKeymap(root)).toEqual(DEFAULT_KEYMAP)
    const saved = await writeKeymap(root, { ...DEFAULT_KEYMAP, search: 'Mod-p' })
    expect(saved.search).toBe('Mod-p')
    expect(JSON.parse(readFileSync(join(root, '.workspace', 'keymap.json'), 'utf8'))).toEqual({ search: 'Mod-p' })
    expect((await readKeymap(root)).search).toBe('Mod-p')
    await writeKeymap(root, DEFAULT_KEYMAP)
    expect(JSON.parse(readFileSync(join(root, '.workspace', 'keymap.json'), 'utf8'))).toEqual({})
  })
})
