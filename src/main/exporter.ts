import { promises as fs } from 'fs'
import { join, extname, basename } from 'path'
import MarkdownIt from 'markdown-it'
import matter from 'gray-matter'
import { makeZip, collectFiles, type ZipEntry } from './zip'
import { readDatabase } from './databases'
import { toCsv } from './dbtools'
import { resolveFromPage } from './linkpaths'
import { safeJoin } from './workspace'
import { splitAlt } from './imagealt'

export type Scope = { kind: 'workspace' } | { kind: 'folder' | 'page'; rel: string }
export type ExportFormat = 'html' | 'docx' | 'md-zip' | 'csv'
export interface Built { name: string; data: Buffer; count: number }

const md = new MarkdownIt({ html: false, linkify: true })
// `![alt|300](src)` is a 300px wide image with alt text "alt", as in the editor
const defaultImage = md.renderer.rules.image!
md.renderer.rules.image = (tokens, idx, options, env, self) => {
  const t = tokens[idx]
  const { alt, width } = splitAlt(self.renderInlineAsText(t.children ?? [], options, env))
  if (width) {
    t.content = alt
    const text = new (t.constructor as new (type: string, tag: string, nesting: number) => typeof t)('text', '', 0)
    text.content = alt
    t.children = [text]
    t.attrSet('width', String(width))
  }
  return defaultImage(tokens, idx, options, env, self)
}
const hidden = (n: string) => n.startsWith('.') || n === 'node_modules'
const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
const exists = (p: string) => fs.access(p).then(() => true, () => false)

/** `[[Trang]]` / `[[Trang|nhãn]]` become plain text, because nothing outside the app can follow them. */
export function stripWikiLinks(text: string): string {
  return text.replace(/\[\[([^\]|]+)(?:\|([^\]]+))?\]\]/g, (_m, t: string, label?: string) => label ?? t)
}

export interface PageDoc { rel: string; title: string; body: string }

const titleOf = (rel: string, data: Record<string, unknown>) => (typeof data['title'] === 'string' && data['title'] ? data['title'] : basename(rel, '.md'))

/** The export adds the title itself, so drop a leading `# Title` line that only repeats it. */
export function dropRepeatedTitle(body: string, title: string): string {
  const m = /^(?:[ \t]*\r?\n)*[ ]{0,3}#[ \t]+(.+?)[ \t]*(?:\r?\n|$)/.exec(body) // a real ATX heading: up to 3 spaces of indent, same line
  return m && m[1].trim() === title.trim() ? body.slice(m[0].length).replace(/^\s*\n/, '') : body
}

async function isDb(root: string, rel: string) {
  return exists(join(root, rel, 'schema.json'))
}

/** Every page .md in scope (database rows are left to the CSV export). */
export async function collectPages(root: string, scope: Scope, dir = ''): Promise<PageDoc[]> {
  if (scope.kind === 'page') {
    const parsed = matter(await fs.readFile(safeJoin(root, scope.rel), 'utf8'))
    const title = titleOf(scope.rel, parsed.data)
    return [{ rel: scope.rel, title, body: dropRepeatedTitle(parsed.content, title) }]
  }
  const start = dir || (scope.kind === 'folder' ? scope.rel : '')
  const out: PageDoc[] = []
  const entries = (await fs.readdir(start ? safeJoin(root, start) : root, { withFileTypes: true })).sort((a, b) => a.name.localeCompare(b.name, 'vi'))
  for (const e of entries) {
    if (hidden(e.name) || e.name === 'assets') continue
    const rel = start ? `${start}/${e.name}` : e.name
    if (e.isDirectory()) {
      if (await isDb(root, rel)) continue
      out.push(...(await collectPages(root, scope, rel)))
    } else if (e.name.endsWith('.md')) {
      const parsed = matter(await fs.readFile(join(root, rel), 'utf8'))
      const title = titleOf(rel, parsed.data)
      out.push({ rel, title, body: dropRepeatedTitle(parsed.content, title) })
    }
  }
  return out
}

export async function collectDatabases(root: string, scope: Scope, dir = ''): Promise<string[]> {
  if (scope.kind === 'page') return []
  const start = dir || (scope.kind === 'folder' ? scope.rel : '')
  const out: string[] = []
  for (const e of await fs.readdir(start ? safeJoin(root, start) : root, { withFileTypes: true })) {
    if (!e.isDirectory() || hidden(e.name) || e.name === 'assets') continue
    const rel = start ? `${start}/${e.name}` : e.name
    if (await isDb(root, rel)) out.push(rel)
    else out.push(...(await collectDatabases(root, scope, rel)))
  }
  return out
}

const MIME: Record<string, string> = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp', '.svg': 'image/svg+xml' }

/** Render one page's Markdown to an HTML fragment, inlining local images as data: URIs so the file stands alone. */
export async function renderPage(root: string, page: PageDoc): Promise<string> {
  let html = md.render(stripWikiLinks(page.body))
  const srcs = [...html.matchAll(/<img src="([^"]+)"/g)].map((m) => m[1])
  for (const src of new Set(srcs)) {
    const rel = resolveFromPage(page.rel, src.replace(/&amp;/g, '&'))
    const mime = rel ? MIME[extname(rel).toLowerCase()] : undefined
    if (!rel || !mime) continue
    try {
      const data = await fs.readFile(safeJoin(root, rel))
      html = html.split(`src="${src}"`).join(`src="data:${mime};base64,${data.toString('base64')}"`)
    } catch { /* leave the broken reference as written */ }
  }
  return html
}

const CSS = 'body{font:16px/1.6 "Segoe UI",Arial,"Noto Sans",sans-serif;color:#1F1E1C;max-width:760px;margin:2rem auto;padding:0 1rem}h1,h2,h3{line-height:1.25}pre,code{font-family:"JetBrains Mono",Consolas,monospace;background:#F4F3F0}pre{padding:.8rem;overflow:auto}code{padding:.1em .3em}blockquote{border-left:3px solid #5B3CC4;margin-left:0;padding-left:1rem;color:#5E5B56}img{max-width:100%}table{border-collapse:collapse}td,th{border:1px solid #E6E3DE;padding:.3rem .6rem}section{page-break-after:always}a{color:#5B3CC4}'

export async function buildHtml(root: string, pages: PageDoc[], title: string): Promise<string> {
  const sections: string[] = []
  for (const p of pages) sections.push(`<section id="${esc(p.rel)}"><h1>${esc(p.title)}</h1>${await renderPage(root, p)}</section>`)
  const toc = pages.length > 1 ? `<nav><h2>Mục lục</h2><ul>${pages.map((p) => `<li><a href="#${esc(p.rel)}">${esc(p.title)}</a></li>`).join('')}</ul></nav>` : ''
  return `<!doctype html><html lang="vi"><head><meta charset="utf-8"><title>${esc(title)}</title><style>${CSS}</style></head><body>${toc}${sections.join('\n')}</body></html>`
}

// ---- Word (.docx): headings, paragraphs, lists, quotes, code; images become a text placeholder ----

type Run = { text: string; b?: boolean; i?: boolean; code?: boolean }

const run = (r: Run, size?: number) => {
  const props = `${r.b ? '<w:b/>' : ''}${r.i ? '<w:i/>' : ''}${r.code ? '<w:rFonts w:ascii="Consolas" w:hAnsi="Consolas"/>' : ''}${size ? `<w:sz w:val="${size}"/>` : ''}`
  return `<w:r>${props ? `<w:rPr>${props}</w:rPr>` : ''}<w:t xml:space="preserve">${esc(r.text)}</w:t></w:r>`
}
const para = (runs: Run[], o: { size?: number; bold?: boolean; indent?: number } = {}) => {
  const ind = o.indent ? `<w:pPr><w:ind w:left="${o.indent}"/></w:pPr>` : ''
  return `<w:p>${ind}${runs.map((r) => run(o.bold ? { ...r, b: true } : r, o.size)).join('')}</w:p>`
}

function inlineRuns(children: { type: string; content: string }[] | null): Run[] {
  const out: Run[] = []
  let b = false
  let i = 0
  for (const t of children ?? []) {
    if (t.type === 'strong_open') b = true
    else if (t.type === 'strong_close') b = false
    else if (t.type === 'em_open') i++
    else if (t.type === 'em_close') i--
    else if (t.type === 'text') out.push({ text: t.content, b, i: i > 0 })
    else if (t.type === 'code_inline') out.push({ text: t.content, code: true })
    else if (t.type === 'softbreak' || t.type === 'hardbreak') out.push({ text: '\n' })
    else if (t.type === 'image') out.push({ text: `[ảnh: ${splitAlt(t.content).alt}]`, i: true })
  }
  return out.length ? out : [{ text: '' }]
}

export function markdownToDocxBody(src: string): string {
  const tokens = md.parse(stripWikiLinks(src), {})
  const out: string[] = []
  const lists: { ordered: boolean; n: number }[] = []
  let quote = 0
  let heading = 0
  const SIZES = [0, 40, 32, 28, 26, 24, 24]
  for (const t of tokens) {
    if (t.type === 'heading_open') heading = Number(t.tag.slice(1))
    else if (t.type === 'heading_close') heading = 0
    else if (t.type === 'blockquote_open') quote++
    else if (t.type === 'blockquote_close') quote--
    else if (t.type === 'bullet_list_open') lists.push({ ordered: false, n: 0 })
    else if (t.type === 'ordered_list_open') lists.push({ ordered: true, n: 0 })
    else if (t.type === 'bullet_list_close' || t.type === 'ordered_list_close') lists.pop()
    else if (t.type === 'list_item_open') lists[lists.length - 1].n++
    else if (t.type === 'inline') {
      const runs = inlineRuns(t.children as never)
      const list = lists[lists.length - 1]
      const lead = list ? [{ text: list.ordered ? `${list.n}. ` : '• ' }] : []
      const indent = lists.length * 360 + quote * 360
      out.push(heading ? para(runs, { size: SIZES[heading], bold: true }) : para([...lead, ...runs], { indent }))
    } else if (t.type === 'fence' || t.type === 'code_block') {
      for (const line of t.content.replace(/\n$/, '').split('\n')) out.push(para([{ text: line, code: true }], { indent: 360 }))
    } else if (t.type === 'hr') out.push(para([{ text: '———' }]))
  }
  return out.join('')
}

export function buildDocx(pages: PageDoc[]): Buffer {
  const body = pages
    .map((p, n) => `${n ? '<w:p><w:r><w:br w:type="page"/></w:r></w:p>' : ''}${para([{ text: p.title }], { size: 48, bold: true })}${markdownToDocxBody(p.body)}`)
    .join('')
  const NS = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"'
  const files: ZipEntry[] = [
    { name: '[Content_Types].xml', data: Buffer.from('<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>') },
    { name: '_rels/.rels', data: Buffer.from('<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>') },
    { name: 'word/document.xml', data: Buffer.from(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document ${NS}><w:body>${body}</w:body></w:document>`) }
  ]
  return makeZip(files)
}

const safeName = (s: string) => s.replace(/[\\/:*?"<>|]/g, '-').trim() || 'xuat'

export function scopeLabel(root: string, scope: Scope): string {
  return scope.kind === 'workspace' ? basename(root) : basename(scope.rel, '.md')
}

/** Build the export in memory. PDF is made from the HTML by the main process (it needs a browser window). */
export async function buildExport(root: string, scope: Scope, format: ExportFormat): Promise<Built> {
  const label = safeName(scopeLabel(root, scope))
  if (format === 'csv') {
    const dbs = await collectDatabases(root, scope)
    if (!dbs.length) throw new Error('Phạm vi này không có database để xuất CSV')
    const files: ZipEntry[] = []
    for (const rel of dbs) files.push({ name: `${safeName(basename(rel))}.csv`, data: Buffer.from(toCsv(await readDatabase(root, rel)), 'utf8') })
    return files.length === 1 ? { name: files[0].name, data: files[0].data, count: 1 } : { name: `${label}-csv.zip`, data: makeZip(files), count: files.length }
  }
  if (format === 'md-zip') {
    const files =
      scope.kind === 'page'
        ? [{ name: basename(scope.rel), data: await fs.readFile(safeJoin(root, scope.rel)) }]
        : await collectFiles(scope.kind === 'folder' ? safeJoin(root, scope.rel) : root, (r) => r.split('/').some((p) => p.startsWith('.') || p === 'node_modules'))
    if (scope.kind === 'page') {
      // pull in the images the page uses so the zip stays self-contained
      const body = files[0].data.toString('utf8')
      for (const m of body.matchAll(/!\[[^\]]*\]\(([^)\s]+)\)/g)) {
        const rel = resolveFromPage(scope.rel, m[1])
        if (rel && MIME[extname(rel).toLowerCase()]) await fs.readFile(safeJoin(root, rel)).then((d) => files.push({ name: rel, data: d }), () => undefined)
      }
    }
    return { name: `${label}-markdown.zip`, data: makeZip(files), count: files.length }
  }
  const pages = await collectPages(root, scope)
  if (!pages.length) throw new Error('Phạm vi này không có trang nào')
  if (format === 'docx') return { name: `${label}.docx`, data: buildDocx(pages), count: pages.length }
  return { name: `${label}.html`, data: Buffer.from(await buildHtml(root, pages, label), 'utf8'), count: pages.length }
}
