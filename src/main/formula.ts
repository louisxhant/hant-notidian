/**
 * A small formula language for database "formula" properties (a subset of Notion formulas).
 * It is parsed and evaluated here: no eval / new Function, no access to anything but the row.
 *
 *   prop("Giá") * prop("Số lượng")
 *   if(prop("Xong"), "✓", concat("còn ", dateBetween(prop("Hạn"), now(), "days"), " ngày"))
 *
 * Values: number, string, boolean, Date, string[] (lists), null (empty).
 * Operators: + - * / %, == != < <= > >=, and/&&, or/||, not/!; "+" joins text when one side is text.
 */

export type FValue = number | string | boolean | Date | string[] | null

export type FormulaNode = Node
type Node =
  | { k: 'num'; v: number }
  | { k: 'str'; v: string }
  | { k: 'bool'; v: boolean }
  | { k: 'call'; name: string; args: Node[] }
  | { k: 'un'; op: string; a: Node }
  | { k: 'bin'; op: string; a: Node; b: Node }

export class FormulaError extends Error {}

type Tok = { t: 'num' | 'str' | 'id' | 'op'; v: string; at: number; end?: number }

const MAX_LEN = 4000
const MAX_DEPTH = 64

function tokenize(src: string): Tok[] {
  if (src.length > MAX_LEN) throw new FormulaError('Công thức quá dài')
  const out: Tok[] = []
  let i = 0
  while (i < src.length) {
    const ch = src[i]
    if (/\s/.test(ch)) { i++; continue }
    if (/[0-9]/.test(ch) || (ch === '.' && /[0-9]/.test(src[i + 1] ?? ''))) {
      const m = /^(\d+\.?\d*|\.\d+)(e[+-]?\d+)?/i.exec(src.slice(i))!
      out.push({ t: 'num', v: m[0], at: i })
      i += m[0].length
      continue
    }
    if (ch === '"' || ch === '\'' || ch === '“') {
      const close = ch === '“' ? '”' : ch
      let s = ''
      let j = i + 1
      for (; j < src.length && src[j] !== close; j++) {
        if (src[j] === '\\' && j + 1 < src.length) { j++; s += src[j] === 'n' ? '\n' : src[j] } else s += src[j]
      }
      if (j >= src.length) throw new FormulaError('Thiếu dấu đóng chuỗi')
      out.push({ t: 'str', v: s, at: i, end: j + 1 })
      i = j + 1
      continue
    }
    const id = /^[\p{L}_][\p{L}\p{N}_]*/u.exec(src.slice(i))
    if (id) { out.push({ t: 'id', v: id[0], at: i }); i += id[0].length; continue }
    const op = /^(==|!=|<=|>=|&&|\|\||[-+*/%(),<>=!])/.exec(src.slice(i))
    if (op) { out.push({ t: 'op', v: op[0] === '=' ? '==' : op[0], at: i }); i += op[0].length; continue }
    throw new FormulaError(`Ký tự không hợp lệ “${ch}”`)
  }
  return out
}

/** Parse an expression; throws FormulaError with a short Vietnamese message. */
export function parseFormula(src: string): Node {
  const toks = tokenize(src)
  let p = 0
  let depth = 0
  const peek = () => toks[p]
  const isOp = (v: string) => peek()?.t === 'op' && peek().v === v
  const isWord = (v: string) => peek()?.t === 'id' && peek().v.toLowerCase() === v
  const expect = (v: string) => {
    if (!isOp(v)) throw new FormulaError(peek() ? `Cần “${v}” ở vị trí ${peek().at + 1}` : `Thiếu “${v}”`)
    p++
  }
  const deeper = <T>(f: () => T): T => {
    if (++depth > MAX_DEPTH) throw new FormulaError('Công thức lồng quá sâu')
    try { return f() } finally { depth-- }
  }

  const or = (): Node => deeper(() => {
    let a = and()
    while (isOp('||') || isWord('or')) { p++; a = { k: 'bin', op: 'or', a, b: and() } }
    return a
  })
  const and = (): Node => {
    let a = cmp()
    while (isOp('&&') || isWord('and')) { p++; a = { k: 'bin', op: 'and', a, b: cmp() } }
    return a
  }
  const cmp = (): Node => {
    const a = add()
    const t = peek()
    if (t?.t === 'op' && ['==', '!=', '<', '<=', '>', '>='].includes(t.v)) { p++; return { k: 'bin', op: t.v, a, b: add() } }
    return a
  }
  const add = (): Node => {
    let a = mul()
    while (isOp('+') || isOp('-')) { const op = toks[p++].v; a = { k: 'bin', op, a, b: mul() } }
    return a
  }
  const mul = (): Node => {
    let a = unary()
    while (isOp('*') || isOp('/') || isOp('%')) { const op = toks[p++].v; a = { k: 'bin', op, a, b: unary() } }
    return a
  }
  const unary = (): Node => deeper(() => {
    if (isOp('-')) { p++; return { k: 'un', op: '-', a: unary() } }
    if (isOp('+')) { p++; return unary() }
    if (isOp('!') || isWord('not')) { p++; return { k: 'un', op: '!', a: unary() } }
    return primary()
  })
  const primary = (): Node => {
    const t = peek()
    if (!t) throw new FormulaError('Công thức chưa xong')
    p++
    if (t.t === 'num') return { k: 'num', v: Number(t.v) }
    if (t.t === 'str') return { k: 'str', v: t.v }
    if (t.t === 'op' && t.v === '(') { const e = or(); expect(')'); return e }
    if (t.t === 'id') {
      const low = t.v.toLowerCase()
      if (low === 'true' || low === 'false') return { k: 'bool', v: low === 'true' }
      if (!isOp('(')) throw new FormulaError(`“${t.v}” không phải hàm; dùng prop("${t.v}") để lấy thuộc tính`)
      p++
      const args: Node[] = []
      if (!isOp(')')) {
        args.push(or())
        while (isOp(',')) { p++; args.push(or()) }
      }
      expect(')')
      if (!(low in FUNCS)) throw new FormulaError(`Không có hàm “${t.v}”`)
      return { k: 'call', name: low, args }
    }
    throw new FormulaError(`Không hiểu “${t.v}” ở vị trí ${t.at + 1}`)
  }

  if (!toks.length) throw new FormulaError('Công thức trống')
  const node = or()
  if (p < toks.length) throw new FormulaError(`Thừa “${toks[p].v}” ở vị trí ${toks[p].at + 1}`)
  return node
}

/* ---------------------------------------------------------------- evaluation */

export interface FormulaContext {
  /** Value of a property of the same row, by its display name (or id). Throws for an unknown name. */
  prop: (name: string) => FValue
  now?: () => Date
}

const isDate = (v: FValue): v is Date => v instanceof Date

/** Date from a Date, an ISO string ("2026-12-09" is local midnight) or a timestamp. */
export function toDate(v: FValue): Date | null {
  if (isDate(v)) return v
  if (typeof v === 'number') return new Date(v)
  if (typeof v !== 'string' || !v.trim()) return null
  const s = v.trim()
  const d = /^\d{4}-\d{2}-\d{2}$/.test(s) ? new Date(`${s}T00:00:00`) : new Date(s.replace(' ', 'T'))
  return Number.isNaN(d.getTime()) ? null : d
}

const two = (n: number) => String(n).padStart(2, '0')
const fmtDate = (d: Date) => `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`
const fmtDateTime = (d: Date) => (d.getHours() || d.getMinutes() ? `${fmtDate(d)} ${two(d.getHours())}:${two(d.getMinutes())}` : fmtDate(d))

/** Text form of a value (numbers lose floating-point noise: 0.1 + 0.2 shows 0.3). */
export function formatValue(v: FValue): string {
  if (v === null) return ''
  if (typeof v === 'number') return Number.isFinite(v) ? String(Number(v.toPrecision(12))) : '∞'
  if (typeof v === 'boolean') return v ? 'true' : 'false'
  if (isDate(v)) return fmtDateTime(v)
  if (Array.isArray(v)) return v.join(', ')
  return v
}

function num(v: FValue, what = 'giá trị'): number {
  if (v === null || v === '') return 0
  if (typeof v === 'number') return v
  if (typeof v === 'boolean') return v ? 1 : 0
  if (isDate(v)) return v.getTime()
  if (typeof v === 'string' && v.trim() !== '' && !Number.isNaN(Number(v))) return Number(v)
  throw new FormulaError(`${what} “${formatValue(v)}” không phải số`)
}

function truthy(v: FValue): boolean {
  if (Array.isArray(v)) return v.length > 0
  if (typeof v === 'string') return v !== '' && v !== 'false'
  return Boolean(v)
}

function compare(a: FValue, b: FValue): number {
  if (isDate(a) || isDate(b)) {
    const x = toDate(a)
    const y = toDate(b)
    if (x && y) return x.getTime() - y.getTime()
  }
  const numeric = (v: FValue) => typeof v === 'number' || typeof v === 'boolean' || v === null
  if (numeric(a) && numeric(b)) return num(a) - num(b)
  if (typeof a === 'number' && typeof b === 'string' && b.trim() !== '' && !Number.isNaN(Number(b))) return a - Number(b)
  if (typeof b === 'number' && typeof a === 'string' && a.trim() !== '' && !Number.isNaN(Number(a))) return Number(a) - b
  return formatValue(a).localeCompare(formatValue(b), 'vi', { numeric: true })
}

const UNITS: Record<string, number> = {
  milliseconds: 1, seconds: 1000, minutes: 60000, hours: 3600000, days: 86400000, weeks: 7 * 86400000
}
const unitOf = (u: FValue): string => {
  const s = String(u ?? 'days').toLowerCase().replace(/s?$/, 's')
  if (!(s in UNITS) && s !== 'months' && s !== 'years') throw new FormulaError(`Đơn vị thời gian không hợp lệ “${String(u)}”`)
  return s
}

type Fn = { min: number; max: number; lazy?: boolean; run: (args: FValue[], ctx: FormulaContext) => FValue }

const FUNCS: Record<string, Fn> = {
  prop: { min: 1, max: 1, run: ([n], ctx) => ctx.prop(String(n)) },
  if: { min: 3, max: 3, run: () => null, lazy: true },
  concat: { min: 0, max: 99, run: (a) => a.map(formatValue).join('') },
  length: { min: 1, max: 1, run: ([v]) => (Array.isArray(v) ? v.length : formatValue(v).length) },
  empty: { min: 1, max: 1, run: ([v]) => v === null || v === '' || (Array.isArray(v) && v.length === 0) },
  contains: { min: 2, max: 2, run: ([a, b]) => (Array.isArray(a) ? a.includes(formatValue(b)) : formatValue(a).includes(formatValue(b))) },
  lower: { min: 1, max: 1, run: ([v]) => formatValue(v).toLowerCase() },
  upper: { min: 1, max: 1, run: ([v]) => formatValue(v).toUpperCase() },
  format: { min: 1, max: 1, run: ([v]) => formatValue(v) },
  tonumber: { min: 1, max: 1, run: ([v]) => { try { return num(v) } catch { return null } } },
  abs: { min: 1, max: 1, run: ([v]) => Math.abs(num(v)) },
  round: { min: 1, max: 2, run: ([v, d]) => { const f = 10 ** num(d ?? 0); return Math.round(num(v) * f) / f } },
  floor: { min: 1, max: 1, run: ([v]) => Math.floor(num(v)) },
  ceil: { min: 1, max: 1, run: ([v]) => Math.ceil(num(v)) },
  min: { min: 1, max: 99, run: (a) => Math.min(...a.flat().map((x) => num(x))) },
  max: { min: 1, max: 99, run: (a) => Math.max(...a.flat().map((x) => num(x))) },
  sum: { min: 0, max: 99, run: (a) => a.flat().reduce<number>((s, x) => s + num(x), 0) },
  now: { min: 0, max: 0, run: (_a, ctx) => (ctx.now ? ctx.now() : new Date()) },
  today: { min: 0, max: 0, run: (_a, ctx) => { const d = ctx.now ? ctx.now() : new Date(); return new Date(d.getFullYear(), d.getMonth(), d.getDate()) } },
  date: { min: 1, max: 1, run: ([v]) => toDate(v) },
  formatdate: { min: 1, max: 1, run: ([v]) => { const d = toDate(v); return d ? fmtDate(d) : '' } },
  datebetween: {
    min: 2, max: 3,
    run: ([a, b, u]) => {
      const x = toDate(a)
      const y = toDate(b)
      if (!x || !y) return null
      const unit = unitOf(u ?? 'days')
      if (unit === 'months' || unit === 'years') {
        let m = (x.getFullYear() - y.getFullYear()) * 12 + (x.getMonth() - y.getMonth())
        if (m > 0 && x.getDate() < y.getDate()) m--
        if (m < 0 && x.getDate() > y.getDate()) m++
        return unit === 'years' ? Math.trunc(m / 12) : m
      }
      return Math.trunc((x.getTime() - y.getTime()) / UNITS[unit])
    }
  },
  dateadd: {
    min: 3, max: 3,
    run: ([a, n, u]) => {
      const d = toDate(a)
      if (!d) return null
      const unit = unitOf(u)
      const out = new Date(d.getTime())
      if (unit === 'months') out.setMonth(out.getMonth() + num(n))
      else if (unit === 'years') out.setFullYear(out.getFullYear() + num(n))
      else out.setTime(out.getTime() + num(n) * UNITS[unit])
      return out
    }
  }
}

/** Names offered as help in the column editor. */
export const FORMULA_FUNCTIONS = ['prop', 'if', 'concat', 'length', 'empty', 'contains', 'lower', 'upper', 'format', 'toNumber', 'abs', 'round', 'floor', 'ceil', 'min', 'max', 'sum', 'now', 'today', 'date', 'formatDate', 'dateBetween', 'dateAdd']

function evalNode(n: Node, ctx: FormulaContext): FValue {
  switch (n.k) {
    case 'num': return n.v
    case 'str': return n.v
    case 'bool': return n.v
    case 'un': {
      const a = evalNode(n.a, ctx)
      return n.op === '-' ? -num(a) : !truthy(a)
    }
    case 'bin': {
      if (n.op === 'and') return truthy(evalNode(n.a, ctx)) && truthy(evalNode(n.b, ctx))
      if (n.op === 'or') return truthy(evalNode(n.a, ctx)) || truthy(evalNode(n.b, ctx))
      const a = evalNode(n.a, ctx)
      const b = evalNode(n.b, ctx)
      switch (n.op) {
        case '+':
          if (typeof a === 'string' || typeof b === 'string' || Array.isArray(a) || Array.isArray(b)) return formatValue(a) + formatValue(b)
          return num(a) + num(b)
        case '-': return num(a) - num(b)
        case '*': return num(a) * num(b)
        case '/': { const d = num(b); if (d === 0) throw new FormulaError('Chia cho 0'); return num(a) / d }
        case '%': { const d = num(b); if (d === 0) throw new FormulaError('Chia cho 0'); return num(a) % d }
        case '==': return compare(a, b) === 0
        case '!=': return compare(a, b) !== 0
        case '<': return compare(a, b) < 0
        case '<=': return compare(a, b) <= 0
        case '>': return compare(a, b) > 0
        case '>=': return compare(a, b) >= 0
      }
      throw new FormulaError(`Phép toán không hợp lệ ${n.op}`)
    }
    case 'call': {
      const f = FUNCS[n.name]
      if (n.args.length < f.min || n.args.length > f.max) throw new FormulaError(`Hàm ${n.name}() nhận ${f.min === f.max ? f.min : `${f.min}–${f.max}`} tham số`)
      if (n.name === 'if') return truthy(evalNode(n.args[0], ctx)) ? evalNode(n.args[1], ctx) : evalNode(n.args[2], ctx)
      return f.run(n.args.map((a) => evalNode(a, ctx)), ctx)
    }
  }
}

/** Evaluate a formula. Errors (bad syntax, unknown property, division by 0…) throw FormulaError. */
export function evaluateFormula(src: string | Node, ctx: FormulaContext): FValue {
  const node = typeof src === 'string' ? parseFormula(src) : src
  const v = evalNode(node, ctx)
  if (typeof v === 'number' && !Number.isFinite(v)) throw new FormulaError('Kết quả không phải số hữu hạn')
  return v
}

/**
 * Properties a formula reads: the literal names in prop("…"), and `dynamic` when a prop() name is
 * computed (then any property may be read). Throws FormulaError when it does not parse.
 */
export function formulaRefs(src: string): { names: string[]; dynamic: boolean } {
  const names = new Set<string>()
  let dynamic = false
  const walk = (n: Node): void => {
    if (n.k === 'call') {
      if (n.name === 'prop') {
        if (n.args[0]?.k === 'str') names.add(n.args[0].v)
        else dynamic = true
      }
      n.args.forEach(walk)
    } else if (n.k === 'un') walk(n.a)
    else if (n.k === 'bin') { walk(n.a); walk(n.b) }
  }
  walk(parseFormula(src))
  return { names: [...names], dynamic }
}

/**
 * The formula with every prop("old") written as prop("new") for renamed properties (`renames`: old
 * name -> new name; names compare without case, as prop() looks them up). Text that does not
 * tokenize is returned unchanged.
 */
export function renameFormulaProps(src: string, renames: Map<string, string>): string {
  let toks: Tok[]
  try { toks = tokenize(src) } catch { return src }
  const byLower = new Map([...renames].map(([k, v]) => [k.toLowerCase(), v]))
  let out = ''
  let last = 0
  for (let i = 0; i + 3 < toks.length; i++) {
    const [f, open, s, close] = toks.slice(i, i + 4)
    if (f.t !== 'id' || f.v.toLowerCase() !== 'prop' || open.t !== 'op' || open.v !== '(' || s.t !== 'str' || close.t !== 'op' || close.v !== ')') continue
    const to = byLower.get(s.v.toLowerCase())
    if (to === undefined) continue
    out += src.slice(last, s.at) + JSON.stringify(to)
    last = s.end!
  }
  return out + src.slice(last)
}
