import { describe, it, expect } from 'vitest'
import { normalizeRel, resolveFromPage, relFromPage, findPage, extractLinks, wikiLinkAt, wikiLinkRangeAt, findUrls, urlRangeAt } from './linkpaths'

describe('normalizeRel / resolveFromPage', () => {
  it('collapses dots and refuses to escape the root', () => {
    expect(normalizeRel('a/./b/../c')).toBe('a/c')
    expect(normalizeRel('../x')).toBeNull()
    expect(normalizeRel('a/../../x')).toBeNull()
  })
  it('resolves relative hrefs against the page folder', () => {
    expect(resolveFromPage('Dự án/Trang.md', '../assets/a%20b.png')).toBe('assets/a b.png')
    expect(resolveFromPage('Trang.md', 'assets/x.png#frag')).toBe('assets/x.png')
    // + # & written encoded in a name are part of it
    expect(resolveFromPage('Dự án/Trang.md', '../60_%E6%8F%90%E6%A1%88%EF%BC%8FProposal/202610-%E3%83%AA%2B%E8%BF%BD/customer%20submit'))
      .toBe('60_提案／Proposal/202610-リ+追/customer submit')
    expect(resolveFromPage('Trang.md', 'a%23b%26c.xlsx')).toBe('a#b&c.xlsx')
    expect(resolveFromPage('Trang.md', '100%.txt')).toBe('100%.txt') // not an escape: kept as written
  })
  it('ignores urls, absolute paths and escapes', () => {
    expect(resolveFromPage('a.md', 'https://x.com/a.md')).toBeNull()
    expect(resolveFromPage('a.md', 'mailto:x@y.z')).toBeNull()
    expect(resolveFromPage('a.md', '/etc/passwd')).toBeNull()
    expect(resolveFromPage('a.md', '../../x.md')).toBeNull()
  })
})

describe('relFromPage', () => {
  it('goes up and down as needed, URL-encoded', () => {
    expect(relFromPage('Dự án/Trang.md', 'assets/a b.png')).toBe('../assets/a%20b.png')
    expect(relFromPage('Trang.md', 'assets/x.png')).toBe('assets/x.png')
    expect(relFromPage('a/b/P.md', 'a/c/Q.md')).toBe('../c/Q.md')
    expect(relFromPage('a/P.md', 'a/Q.md')).toBe('Q.md')
  })
  it('round-trips with resolveFromPage', () => {
    for (const [page, target] of [['Dự án/Trang.md', 'assets/ảnh 1.png'], ['a/b/P.md', 'a/c/Q đ.md'], ['P.md', 'x/y.md']]) {
      expect(resolveFromPage(page, relFromPage(page, target))).toBe(target)
    }
  })
})

describe('findPage', () => {
  const paths = ['Kế hoạch.md', 'Dự án/Kiến trúc.md', 'Dự án/Họp.md', 'Cá nhân/Họp.md']
  it('matches name ignoring case and diacritics', () => {
    expect(findPage('ke hoach', paths)).toBe('Kế hoạch.md')
    expect(findPage('KIẾN TRÚC', paths)).toBe('Dự án/Kiến trúc.md')
    expect(findPage('Dự án/Họp', paths)).toBe('Dự án/Họp.md')
  })
  it('prefers the page next to the current one when ambiguous', () => {
    expect(findPage('Họp', paths, 'Cá nhân/x.md')).toBe('Cá nhân/Họp.md')
    expect(findPage('Họp', paths, 'Dự án/y.md')).toBe('Dự án/Họp.md')
  })
  it('returns null for unknown or empty names', () => {
    expect(findPage('Không có', paths)).toBeNull()
    expect(findPage('  ', paths)).toBeNull()
  })
})

describe('extractLinks / wikiLinkAt', () => {
  it('finds wiki and markdown links but not images', () => {
    const t = 'Xem [[Kế hoạch]] và [[Họp|buổi họp]], [bài](Dự%20án/Họp.md), ![ảnh](assets/a.png)'
    expect(extractLinks(t)).toEqual([
      { kind: 'wiki', target: 'Kế hoạch' },
      { kind: 'wiki', target: 'Họp' },
      { kind: 'md', target: 'Dự%20án/Họp.md' }
    ])
  })
  it('finds the wiki link under an offset', () => {
    const t = 'a [[Trang]] b'
    expect(wikiLinkAt(t, 5)).toBe('Trang')
    expect(wikiLinkAt(t, 0)).toBeNull()
    expect(wikiLinkAt(t, 12)).toBeNull()
  })
  it('gives where the wiki link under an offset starts and ends', () => {
    expect(wikiLinkRangeAt('a [[Trang|tên]] b', 4)).toEqual({ name: 'Trang', start: 2, end: 15 })
    expect(wikiLinkRangeAt('a b', 1)).toBeNull()
  })
})

describe('plain-text web addresses', () => {
  it('finds them without trailing punctuation or an unmatched bracket', () => {
    const t = 'BOX: https://takenaka.box.com/s/kxo9 xem (http://a.vn/x_(y)). Hết'
    expect(findUrls(t).map((u) => u.url)).toEqual(['https://takenaka.box.com/s/kxo9', 'http://a.vn/x_(y)'])
    expect(urlRangeAt(t, 10)).toEqual({ url: 'https://takenaka.box.com/s/kxo9', start: 5, end: 36 })
    expect(urlRangeAt(t, 2)).toBeNull()
  })
})
