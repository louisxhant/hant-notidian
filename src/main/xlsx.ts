import { readZip } from './zip'

/** Read the first sheet of an .xlsx as rows of text. Formulas keep their cached value; dates become YYYY-MM-DD. */
const unxml = (s: string) =>
  s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_m, n: string) => String.fromCodePoint(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_m, n: string) => String.fromCodePoint(parseInt(n, 16)))
    .replace(/&amp;/g, '&')

/** Text of all <t> runs inside a fragment (a rich-text string is several runs). */
const textOf = (xml: string) => [...xml.matchAll(/<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g)].map((m) => unxml(m[1])).join('')

const colIndex = (ref: string): number => {
  let n = 0
  for (const ch of ref.replace(/[0-9]/g, '')) n = n * 26 + (ch.charCodeAt(0) - 64)
  return n - 1
}

/** Excel serial day number -> ISO date (1900 date system, with Excel's phantom 1900-02-29). */
export function serialToIso(serial: number): string {
  const days = Math.floor(serial)
  const ms = Date.UTC(1899, 11, 30) + days * 86400000
  return new Date(ms).toISOString().slice(0, 10)
}

const BUILTIN_DATE = new Set([14, 15, 16, 17, 18, 19, 20, 21, 22, 45, 46, 47])

function dateStyles(styles: string): Set<number> {
  const custom = new Set<number>()
  for (const m of styles.matchAll(/<numFmt\s+[^>]*numFmtId="(\d+)"[^>]*formatCode="([^"]*)"/g)) {
    // a date format has d/m/y tokens outside quotes and brackets
    const code = unxml(m[2]).replace(/"[^"]*"|\[[^\]]*\]|\\./g, '')
    if (/[dmy]/i.test(code) && !/[#0]/.test(code.replace(/0+\.?0*/g, ''))) custom.add(Number(m[1]))
  }
  const xfs = /<cellXfs[^>]*>([\s\S]*?)<\/cellXfs>/.exec(styles)?.[1] ?? ''
  const out = new Set<number>()
  let i = 0
  for (const m of xfs.matchAll(/<xf\s[^>]*?numFmtId="(\d+)"/g)) {
    const id = Number(m[1])
    if (BUILTIN_DATE.has(id) || custom.has(id)) out.add(i)
    i++
  }
  return out
}

export function readXlsx(buf: Buffer): string[][] {
  const files = new Map(readZip(buf).map((e) => [e.name, e.data]))
  const get = (n: string) => files.get(n)?.toString('utf8')
  const sheetName = [...files.keys()].filter((n) => /^xl\/worksheets\/sheet\d+\.xml$/.test(n)).sort((a, b) => a.localeCompare(b, undefined, { numeric: true }))[0]
  if (!sheetName) throw new Error('Không phải file Excel (.xlsx) hợp lệ')
  const shared = [...(get('xl/sharedStrings.xml') ?? '').matchAll(/<si>([\s\S]*?)<\/si>/g)].map((m) => textOf(m[1]))
  const dates = dateStyles(get('xl/styles.xml') ?? '')
  const rows: string[][] = []
  for (const rm of get(sheetName)!.matchAll(/<row\b[^>]*?(?:\/>|>([\s\S]*?)<\/row>)/g)) {
    const cells: string[] = []
    for (const cm of (rm[1] ?? '').matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
      const attrs = cm[1]
      const ref = /\br="([A-Z]+\d+)"/.exec(attrs)?.[1]
      const type = /\bt="(\w+)"/.exec(attrs)?.[1]
      const style = Number(/\bs="(\d+)"/.exec(attrs)?.[1] ?? -1)
      const v = /<v>([\s\S]*?)<\/v>/.exec(cm[2] ?? '')?.[1]
      let text = ''
      if (type === 's') text = shared[Number(v)] ?? ''
      else if (type === 'inlineStr') text = textOf(cm[2] ?? '')
      else if (type === 'b') text = v === '1' ? 'true' : 'false'
      else if (v !== undefined) {
        const n = Number(v)
        text = dates.has(style) && Number.isFinite(n) ? serialToIso(n) : unxml(v)
      }
      const i = ref ? colIndex(ref) : cells.length
      while (cells.length < i) cells.push('')
      cells[i] = text
    }
    rows.push(cells)
  }
  while (rows.length && rows[rows.length - 1].every((c) => !c)) rows.pop()
  return rows
}

const csvCell = (t: string) => (/[",\r\n]/.test(t) || /^\s|\s$/.test(t) ? `"${t.replace(/"/g, '""')}"` : t)

/** The sheet as CSV text, so it goes through the same typing and import path as a CSV file. */
export function xlsxToCsv(buf: Buffer): string {
  const rows = readXlsx(buf)
  if (!rows.length) throw new Error('Bảng tính trống')
  const width = Math.max(...rows.map((r) => r.length))
  return rows.map((r) => Array.from({ length: width }, (_v, i) => csvCell(r[i] ?? '')).join(',')).join('\r\n') + '\r\n'
}
