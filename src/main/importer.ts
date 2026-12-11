import { promises as fs } from 'fs'
import { join, dirname, basename, extname } from 'path'
import { readZip, safeEntryPath, type ZipEntry } from './zip'
import { resolveFromPage, relFromPage } from './linkpaths'
import { createDatabaseFromCsv } from './dbtools'

export interface ImportResult { folder: string; pages: number; assets: number; databases: number; rewritten: number; warnings: string[] }
export type Progress = (done: number, total: number, what: string) => void

const exists = (p: string) => fs.access(p).then(() => true, () => false)

async function freshFolder(root: string, base: string): Promise<string> {
  let folder = `Nhập-${base}`
  for (let i = 2; await exists(join(root, folder)); i++) folder = `Nhập-${base}-${i}`
  await fs.mkdir(join(root, folder))
  return folder
}

const ASSET = /\.(png|jpe?g|gif|webp|svg|pdf)$/i
const NOTION_ID = /\s+[0-9a-f]{32}$/i

/** "Trang con 0123abcd…(32 hex)" -> "Trang con". Notion adds this id to every file and folder. */
export function stripNotionId(segment: string): string {
  const dot = segment.lastIndexOf('.')
  const ext = dot > 0 && segment.length - dot <= 5 ? segment.slice(dot) : ''
  const stem = ext ? segment.slice(0, dot) : segment
  return stem.replace(NOTION_ID, '') + ext
}

/** Notion exports sometimes nest .zip parts inside the .zip. */
export function flattenZips(entries: ZipEntry[], depth = 0): ZipEntry[] {
  const out: ZipEntry[] = []
  for (const e of entries) {
    if (/\.zip$/i.test(e.name) && depth < 3) {
      try { out.push(...flattenZips(readZip(e.data), depth + 1)); continue } catch { /* not a zip after all */ }
    }
    out.push(e)
  }
  return out
}

/** Rewrite relative links/images in `text` (written for `fromOld`) to the new file layout. */
export function rewriteLinks(text: string, fromOld: string, fromNew: string, map: Map<string, string>): { text: string; n: number } {
  let n = 0
  const out = text.replace(/(!?\[[^\]\n]*\])\(([^)\s]+)(\s+"[^"]*")?\)/g, (all, label: string, href: string, title = '') => {
    const target = resolveFromPage(fromOld, href)
    if (!target) return all
    const mapped = map.get(target) ?? map.get(target.normalize('NFC'))
    if (!mapped) return all
    n++
    return `${label}(${relFromPage(fromNew, mapped)}${title})`
  })
  return { text: out, n }
}

/** Notion zip: ids stripped from names, links and images rewritten, CSV tables become databases. */
export async function importNotionZip(root: string, zipFile: string, onProgress: Progress = () => undefined): Promise<ImportResult> {
  const entries = flattenZips(readZip(await fs.readFile(zipFile)))
  const folder = await freshFolder(root, basename(zipFile).replace(/\.zip$/i, '').replace(/-Part-\d+$/i, '').slice(0, 60))
  const warnings: string[] = []
  const rename = (name: string) => name.split('/').map((s) => stripNotionId(s.normalize('NFC'))).join('/')

  // old path -> new path (inside the import folder), so links can be re-pointed after the move
  const map = new Map<string, string>()
  const taken = new Set<string>()
  for (const e of entries) {
    if (!/\.md$/i.test(e.name) && !ASSET.test(e.name)) continue
    let np = rename(e.name)
    for (let i = 2; taken.has(np.toLowerCase()); i++) np = np.replace(/(\.[^./]+)$/, ` ${i}$1`)
    taken.add(np.toLowerCase())
    map.set(e.name.normalize('NFC'), np)
  }

  const total = entries.length
  let done = 0
  const r: ImportResult = { folder, pages: 0, assets: 0, databases: 0, rewritten: 0, warnings }
  for (const e of entries) {
    onProgress(++done, total, e.name)
    const mapped = map.get(e.name.normalize('NFC'))
    if (mapped) {
      const dest = safeEntryPath(join(root, folder), mapped)
      if (!dest) { warnings.push(`Bỏ qua đường dẫn không an toàn: ${e.name}`); continue }
      await fs.mkdir(dirname(dest), { recursive: true })
      if (/\.md$/i.test(e.name)) {
        const w = rewriteLinks(e.data.toString('utf8'), e.name.normalize('NFC'), mapped, map)
        r.rewritten += w.n
        await fs.writeFile(dest, w.text, 'utf8')
        r.pages++
      } else {
        await fs.writeFile(dest, e.data)
        r.assets++
      }
    } else if (/\.csv$/i.test(e.name) && !/_all\.csv$/i.test(e.name)) {
      try {
        const name = `${folder}-${stripNotionId(basename(e.name, '.csv'))}`
        await createDatabaseFromCsv(root, name, e.data.toString('utf8').replace(/^﻿/, ''))
        r.databases++
      } catch (err) { warnings.push(`Không nhập được bảng ${e.name}: ${(err as Error).message}`) }
    }
  }
  return r
}

async function walk(dir: string, rel = ''): Promise<string[]> {
  const out: string[] = []
  for (const e of await fs.readdir(join(dir, rel), { withFileTypes: true })) {
    if (e.name.startsWith('.') || e.name === 'node_modules') continue // .obsidian, .trash, .git
    const r = rel ? `${rel}/${e.name}` : e.name
    if (e.isDirectory()) out.push(...(await walk(dir, r)))
    else if (e.isFile()) out.push(r)
  }
  return out
}

/** Obsidian-only syntax: ![[img.png]] -> ![](path), ![[img.png|300]] -> ![|300](path), ![[Note]] -> [[Note]]; [[wiki]] and frontmatter stay as they are. */
export function convertObsidian(text: string, fromRel: string, byName: Map<string, string>): { text: string; n: number } {
  let n = 0
  const out = text.replace(/!\[\[([^\]\n|#]+)(?:#[^\]\n|]*)?(?:\|([^\]\n]*))?\]\]/g, (all, target: string, size?: string) => {
    const name = target.trim()
    if (ASSET.test(name)) {
      const hit = byName.get(name.toLowerCase()) ?? byName.get(basename(name).toLowerCase())
      if (!hit) return all
      n++
      // ![[p.png|300]] / ![[p.png|300x200]] is a 300px wide image: ![|300](path), as the editor writes it
      const px = size ? /^\s*(\d{1,5})(?:x\d{1,5})?\s*$/.exec(size) : null
      const alt = px ? (Number(px[1]) > 0 ? `|${Number(px[1])}` : '') : size ?? ''
      return `![${alt}](${relFromPage(fromRel, hit)})`
    }
    n++
    return `[[${name}]]`
  })
  return { text: out, n }
}

/** Obsidian vault: copies notes and attachments into a new folder, fixing embeds; never touches the source. */
export async function importObsidianVault(root: string, vault: string, onProgress: Progress = () => undefined): Promise<ImportResult> {
  const files = await walk(vault)
  const folder = await freshFolder(root, basename(vault))
  const byName = new Map<string, string>()
  for (const f of files) if (ASSET.test(f)) byName.set(basename(f).toLowerCase(), f)
  const r: ImportResult = { folder, pages: 0, assets: 0, databases: 0, rewritten: 0, warnings: [] }
  let done = 0
  for (const f of files) {
    onProgress(++done, files.length, f)
    const isMd = extname(f).toLowerCase() === '.md'
    if (!isMd && !ASSET.test(f)) continue
    const dest = join(root, folder, f)
    await fs.mkdir(dirname(dest), { recursive: true })
    if (isMd) {
      const c = convertObsidian(await fs.readFile(join(vault, f), 'utf8'), f, byName)
      r.rewritten += c.n
      await fs.writeFile(dest, c.text, 'utf8')
      r.pages++
    } else {
      await fs.copyFile(join(vault, f), dest)
      r.assets++
    }
  }
  return r
}
