import { describe, it, expect, beforeEach } from 'vitest'
import { mkdtempSync, readFileSync, existsSync, readdirSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { writePage } from './workspace'
import { readConfig, writeConfig, normalizeConfig, exportWorkspace, importFolder, DEFAULT_CONFIG } from './config'

let root: string
let other: string
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'cfg-'))
  other = mkdtempSync(join(tmpdir(), 'oth-'))
})

describe('config', () => {
  it('returns defaults when no file exists or file is corrupt', async () => {
    expect(await readConfig(root)).toEqual(DEFAULT_CONFIG)
    await writePage(root, '.workspace/config.json', {}, '{not json')
    expect(await readConfig(root)).toEqual(DEFAULT_CONFIG)
  })
  it('writes and reads back', async () => {
    await writeConfig(root, { linkStyle: 'markdown', saveDebounceMs: 2500 })
    expect(JSON.parse(readFileSync(join(root, '.workspace', 'config.json'), 'utf8')).saveDebounceMs).toBe(2500)
    expect((await readConfig(root)).linkStyle).toBe('markdown')
  })
  it('clamps and sanitises values', () => {
    expect(normalizeConfig({ saveDebounceMs: 1 }).saveDebounceMs).toBe(300)
    expect(normalizeConfig({ saveDebounceMs: 999999 }).saveDebounceMs).toBe(30000)
    expect(normalizeConfig({ saveDebounceMs: NaN }).saveDebounceMs).toBe(1500)
    expect(normalizeConfig({ linkStyle: 'x' as never }).linkStyle).toBe('wiki')
    expect(normalizeConfig({ attachments: '../outside' }).attachments).toBe('assets/')
    expect(normalizeConfig({ attachments: 'C:\\evil' }).attachments).toBe('assets/')
    expect(normalizeConfig({ attachments: 'files' }).attachments).toBe('files/')
  })
})

describe('export / import', () => {
  it('exports pages but not .workspace', async () => {
    await writePage(root, 'a.md', {}, 'x')
    await writePage(root, 'd/b.md', {}, 'y')
    await writePage(root, '.workspace/config.json', {}, '{}')
    const n = await exportWorkspace(root, other)
    expect(n).toBe(2)
    const out = join(other, readdirSync(other)[0])
    expect(existsSync(join(out, 'd', 'b.md'))).toBe(true)
    expect(existsSync(join(out, '.workspace'))).toBe(false)
  })
  it('refuses to export into the workspace itself', async () => {
    await expect(exportWorkspace(root, join(root, 'sub'))).rejects.toThrow()
  })
  it('imports into a fresh subfolder and never overwrites', async () => {
    await writePage(other, 'n.md', {}, 'imported')
    await writePage(other, 'skip.exe', {}, 'no')
    const r1 = await importFolder(root, other)
    expect(r1.files).toBe(1)
    expect(readFileSync(join(root, r1.folder, 'n.md'), 'utf8')).toBe('imported')
    const r2 = await importFolder(root, other)
    expect(r2.folder).not.toBe(r1.folder)
  })
})

describe('editor settings', () => {
  it('defaults on, bad values fall back, template is a string', () => {
    const c = normalizeConfig({ autoClose: 'x' as never, fileNaming: 'zzz' as never, pageTemplate: 5 as never })
    expect(c.autoClose).toBe(true)
    expect(c.fileNaming).toBe('title')
    expect(c.pageTemplate).toBe('# {{title}}\n')
    expect(normalizeConfig({ spellcheck: false }).spellcheck).toBe(false)
  })
})
