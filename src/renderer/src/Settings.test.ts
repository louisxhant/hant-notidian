// @vitest-environment jsdom
import { describe, it, expect } from 'vitest'
import { applyAppearance, resolveTheme, DEFAULT_APPEARANCE } from './Settings'
import { readFileSync } from 'fs'
import { join } from 'path'

const src = (f: string) => readFileSync(join(process.cwd(), 'src/renderer/src', f), 'utf8')

describe('appearance', () => {
  it('"system" follows the OS preference', () => {
    const a = { ...DEFAULT_APPEARANCE, theme: 'system' as const }
    expect(resolveTheme(a, true)).toBe('dark')
    expect(resolveTheme(a, false)).toBe('light')
    expect(resolveTheme({ ...a, theme: 'light' }, true)).toBe('light')
  })
  it('dark mode swaps in a readable accent', () => {
    applyAppearance({ ...DEFAULT_APPEARANCE, accent: '#1F1E1C', theme: 'dark' })
    expect(document.documentElement.dataset.theme).toBe('dark')
    expect(document.documentElement.style.getPropertyValue('--accent')).toBe('#ECEBE8')
    applyAppearance({ ...DEFAULT_APPEARANCE, accent: '#1F1E1C', theme: 'light' })
    expect(document.documentElement.style.getPropertyValue('--accent')).toBe('#1F1E1C')
  })
  it('no colour is hard-coded outside the theme variables', () => {
    const css = src('styles.css').split('\n').slice(2).join('\n')
    expect(css.match(/#[0-9a-fA-F]{3,8}\b|rgba?\(/g) ?? []).toEqual([])
    const tsx = ['App', 'Settings', 'Editor', 'CommentsPanel', 'DatabaseView', 'ConflictPanel', 'HistoryPanel', 'SearchBox', 'TrashView', 'ColumnEditor', 'NewDatabase']
      .map((f) => src(`${f}.tsx`)).join('\n')
    expect(tsx.match(/style=\{\{[^}]*#[0-9a-fA-F]{3,8}/g) ?? []).toEqual([])
  })
})
