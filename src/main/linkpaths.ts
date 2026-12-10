// Pure path helpers shared by main and renderer: no imports, so they work in both.

/** Collapse "." and ".." in a '/' separated path; null if it climbs out of the root. */
export function normalizeRel(p: string): string | null {
  const out: string[] = []
  for (const part of p.split('/')) {
    if (!part || part === '.') continue
    if (part === '..') {
      if (!out.length) return null
      out.pop()
    } else out.push(part)
  }
  return out.join('/')
}

const dirOf = (p: string) => (p.includes('/') ? p.slice(0, p.lastIndexOf('/')) : '')

/** Root-relative path that an href written inside `pageRel` points to. */
export function resolveFromPage(pageRel: string, href: string): string | null {
  // the fragment and query go first, while # and ? are still the separators (a %23 in a name is part of it)
  const raw = href.split('#')[0].split('?')[0]
  if (!raw || /^[a-z][a-z0-9+.-]*:/i.test(raw) || raw.startsWith('/') || raw.startsWith('\\')) return null
  // each part on its own: decodeURI would leave %2B (+), %23 (#), %26 (&)… encoded, and miss the file
  const h = raw.split('/').map((part) => { try { return decodeURIComponent(part) } catch { return part } }).join('/')
  if (h.startsWith('/') || h.startsWith('\\')) return null
  const dir = dirOf(pageRel)
  return normalizeRel(dir ? `${dir}/${h}` : h)
}

/** href (relative to the page's folder) for a root-relative target, URL-encoded. */
export function relFromPage(pageRel: string, targetRel: string): string {
  const from = dirOf(pageRel).split('/').filter(Boolean)
  const to = targetRel.split('/').filter(Boolean)
  let i = 0
  while (i < from.length && i < to.length - 1 && from[i] === to[i]) i++
  const parts = [...from.slice(i).map(() => '..'), ...to.slice(i)]
  return parts.map(encodeURIComponent).join('/')
}

const fold = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/đ/g, 'd')
const baseName = (p: string) => (p.split('/').pop() ?? p).replace(/\.md$/i, '')

/**
 * Page a [[wiki link]] means: exact path or file name, ignoring case and
 * diacritics. Several matches: the one next to the current page, else the shallowest.
 */
export function findPage(name: string, paths: string[], fromPage = ''): string | null {
  const target = fold(name.trim().replace(/\.md$/i, ''))
  if (!target) return null
  const hits = paths.filter((p) => fold(p.replace(/\.md$/i, '')) === target || fold(baseName(p)) === target)
  if (!hits.length) return null
  const here = dirOf(fromPage)
  return [...hits].sort((a, b) => Number(dirOf(a) !== here) - Number(dirOf(b) !== here) || a.split('/').length - b.split('/').length || a.localeCompare(b))[0]
}

export interface FoundLink { kind: 'wiki' | 'md'; target: string }

/** Every [[wiki]] and [text](href) link in a Markdown text (images excluded). */
export function extractLinks(text: string): FoundLink[] {
  const out: FoundLink[] = []
  for (const m of text.matchAll(/\[\[([^\]\n|]+)(?:\|[^\]\n]*)?\]\]/g)) out.push({ kind: 'wiki', target: m[1].trim() })
  for (const m of text.matchAll(/(?<!!)\[[^\]\n]*\]\(([^)\s]+)\)/g)) out.push({ kind: 'md', target: m[1] })
  return out
}

/** Wiki link under a text offset, e.g. cursor inside "[[Trang]]" -> "Trang". */
export function wikiLinkAt(text: string, offset: number): string | null {
  return wikiLinkRangeAt(text, offset)?.name ?? null
}

/** Wiki link under a text offset with where it starts and ends in the text (end is exclusive). */
export function wikiLinkRangeAt(text: string, offset: number): { name: string; start: number; end: number } | null {
  for (const m of text.matchAll(/\[\[([^\]\n|]+)(?:\|[^\]\n]*)?\]\]/g)) {
    const start = m.index ?? 0
    if (offset >= start && offset <= start + m[0].length) return { name: m[1].trim(), start, end: start + m[0].length }
  }
  return null
}

/** Web addresses written as plain text ("BOX: https://…"), with where each starts and ends (end exclusive). */
export function findUrls(text: string): { url: string; start: number; end: number }[] {
  const out: { url: string; start: number; end: number }[] = []
  for (const m of text.matchAll(/\bhttps?:\/\/[^\s<>"'`\]\[]+/gi)) {
    // punctuation that ends a sentence is not part of the address, nor an unmatched closing bracket
    let url = m[0].replace(/[.,;:!?]+$/, '')
    while (url.endsWith(')') && (url.match(/\(/g)?.length ?? 0) < (url.match(/\)/g)?.length ?? 0)) url = url.slice(0, -1).replace(/[.,;:!?]+$/, '')
    const start = m.index ?? 0
    out.push({ url, start, end: start + url.length })
  }
  return out
}

/** The plain-text web address under a text offset. */
export function urlRangeAt(text: string, offset: number): { url: string; start: number; end: number } | null {
  return findUrls(text).find((u) => offset >= u.start && offset <= u.end) ?? null
}
