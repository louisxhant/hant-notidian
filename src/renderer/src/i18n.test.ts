import { describe, it, expect } from 'vitest'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { EN, JA, tr, detectLang } from './i18n'

const holes = (s: string) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort().join(',')

describe('i18n', () => {
  it('ja and en cover the same strings', () => {
    expect(Object.keys(JA).sort()).toEqual(Object.keys(EN).sort())
  })
  it('placeholders match the Vietnamese source in every language', () => {
    for (const d of [EN, JA]) for (const [vi, out] of Object.entries(d)) expect(holes(out), vi).toBe(holes(vi))
  })
  it('every literal tr("…") key in the renderer sources has an English and a Japanese translation', () => {
    const dir = __dirname
    const missing: string[] = []
    for (const f of readdirSync(dir).filter((n) => /\.tsx?$/.test(n) && !/\.test\.tsx?$/.test(n))) {
      const src = readFileSync(join(dir, f), 'utf8')
      for (const m of src.matchAll(/\btr\(\s*'((?:[^'\\]|\\.)*)'/g)) {
        const key = m[1].replace(/\\'/g, "'")
        if (!(key in EN) || !(key in JA)) missing.push(`${f}: ${key}`)
      }
    }
    expect(missing).toEqual([])
  })
  it('translates, fills placeholders, and falls back to Vietnamese', () => {
    expect(tr('Cài đặt', undefined, 'en')).toBe('Settings')
    expect(tr('Cài đặt', undefined, 'ja')).toBe('設定')
    expect(tr('⚠ {n} xung đột cần xử lý', { n: 3 }, 'en')).toBe('⚠ 3 conflicts to resolve')
    expect(tr('Chưa có bản dịch', undefined, 'en')).toBe('Chưa có bản dịch')
    expect(tr('Cài đặt', undefined, 'vi')).toBe('Cài đặt')
  })
  it('only vi/en/ja are accepted as a stored language', () => {
    expect(detectLang('ja')).toBe('ja')
    expect(detectLang('fr')).toBe('vi')
    expect(detectLang(null)).toBe('vi')
  })
})
