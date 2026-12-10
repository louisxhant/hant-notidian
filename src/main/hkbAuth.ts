/**
 * Signing the desktop app in to HKB (hant-notidian#102, louisxhant/hant-copy#106): the owner logs in on HKB's own web
 * page in the browser (password, passkey, MFA), never in the app. OAuth 2.1 for native apps (RFC 8252): a fixed public
 * client `notidian-desktop`, PKCE S256, and a one-time HTTP listener on 127.0.0.1 that receives the code.
 *
 * Tokens stay on this machine, encrypted (Electron safeStorage), outside the workspace (which OneDrive syncs).
 */
import { createHash, randomBytes } from 'crypto'
import { promises as fs } from 'fs'
import { createServer, type Server } from 'http'
import { dirname } from 'path'

export const CLIENT_ID = 'notidian-desktop'
const LOGIN_TIMEOUT = 10 * 60_000
/** A token this close to expiry is refreshed before use. */
const EARLY_MS = 60_000
/** A token call that hangs must not hold every HKB call behind it. */
const TOKEN_TIMEOUT = 30_000

export interface Tokens { access: string; refresh: string; expiresAt: number }
export interface Saved extends Tokens { origin: string }

/** The token endpoint refused the grant (expired or revoked): the owner must sign in again. */
export class NeedsLogin extends Error {}

const b64url = (b: Buffer) => b.toString('base64url')
export function pkce(): { verifier: string; challenge: string } {
  const verifier = b64url(randomBytes(32)) // 43 characters
  return { verifier, challenge: b64url(createHash('sha256').update(verifier).digest()) }
}

async function tokenCall(origin: string, form: Record<string, string>, now: () => number): Promise<Tokens> {
  let r: Response
  try {
    r = await fetch(`${origin}/oauth/token`, {
      method: 'POST',
      signal: AbortSignal.timeout(TOKEN_TIMEOUT),
      headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
      body: new URLSearchParams({ client_id: CLIENT_ID, ...form }).toString()
    })
  } catch (e) {
    throw new Error(`Không kết nối được HKB: ${(e as Error).message}`)
  }
  const body = (await r.json().catch(() => ({}))) as { access_token?: string; refresh_token?: string; expires_in?: number; error?: string }
  if (r.status === 400 || r.status === 401) {
    if (body.error === 'invalid_grant' || body.error === 'invalid_client') throw new NeedsLogin('Phiên HKB đã hết, cần đăng nhập lại')
  }
  if (!r.ok || !body.access_token || !body.refresh_token) throw new Error(`HKB không cấp token (${body.error || r.status})`)
  return { access: body.access_token, refresh: body.refresh_token, expiresAt: now() + (body.expires_in ?? 3600) * 1000 }
}

const page = (title: string, text: string) =>
  `<!doctype html><meta charset="utf-8"><title>${title}</title><body style="font-family:system-ui,sans-serif;max-width:32rem;margin:15vh auto;text-align:center;color:#1f2a26">` +
  `<h1 style="font-size:1.4rem">${title}</h1><p>${text}</p></body>`

/**
 * Make sure an HKB answers at this address before its login page opens in the browser: its OAuth metadata names this
 * origin as issuer and HKB's own login page. Another site would otherwise get a browser tab asking for a password.
 */
export async function checkHkb(origin: string, signal?: AbortSignal): Promise<void> {
  let meta: { issuer?: unknown; authorization_endpoint?: unknown } = {}
  try {
    const wait = AbortSignal.timeout(TOKEN_TIMEOUT)
    const r = await fetch(`${origin}/.well-known/oauth-authorization-server`, { signal: signal ? AbortSignal.any([wait, signal]) : wait, headers: { Accept: 'application/json' } })
    if (r.ok) meta = ((await r.json().catch(() => null)) ?? {}) as typeof meta
    if (signal?.aborted) throw new Error('Đã huỷ đăng nhập HKB')
  } catch (e) {
    if (signal?.aborted) throw new Error('Đã huỷ đăng nhập HKB', { cause: e })
    throw new Error(`Không kết nối được HKB ở ${origin}: ${(e as Error).message}`)
  }
  const same = (v: unknown) => typeof v === 'string' && v.replace(/\/+$/, '') === origin
  if (!same(meta.issuer) || meta.authorization_endpoint !== `${origin}/oauth/authorize`) throw new Error(`Không thấy HKB ở ${origin}`)
}

/**
 * Open HKB's login page in the browser and wait for it to send the code back to a listener on 127.0.0.1, then trade
 * the code for tokens. Rejects when the owner cancels on the page, when the answer does not match this attempt
 * (state), or after ten minutes.
 */
export async function login(opts: {
  origin: string
  openExternal: (url: string) => Promise<unknown>
  timeoutMs?: number
  now?: () => number
  signal?: AbortSignal
}): Promise<Saved> {
  const origin = new URL(opts.origin).origin
  const now = opts.now ?? Date.now
  await checkHkb(origin, opts.signal)
  // cancelled while HKB was being checked: no login page opens (an abort that already happened is not sent again)
  if (opts.signal?.aborted) throw new Error('Đã huỷ đăng nhập HKB')
  const { verifier, challenge } = pkce()
  const state = b64url(randomBytes(16))
  let server: Server | undefined
  let timer: NodeJS.Timeout | undefined
  try {
    const code = await new Promise<{ code: string; redirect: string }>((ok, fail) => {
      let redirect = ''
      server = createServer((req, res) => {
        const url = new URL(req.url ?? '/', 'http://127.0.0.1')
        if (url.pathname !== '/callback') { res.writeHead(404).end(); return }
        const send = (status: number, title: string, text: string) => {
          res.writeHead(status, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' })
          res.end(page(title, text))
        }
        // only the answer to this attempt counts; anything else (another tab, a stale link) is ignored
        if (url.searchParams.get('state') !== state) { send(400, 'Không khớp', 'Liên kết này không thuộc lần đăng nhập đang chờ. Hãy bấm đăng nhập lại trong Notidian.'); return }
        const iss = url.searchParams.get('iss')
        if (iss && iss !== origin) { send(400, 'Không khớp', 'Máy chủ trả lời không phải HKB.'); fail(new Error('HKB trả lời từ máy chủ khác')); return }
        const error = url.searchParams.get('error')
        const got = url.searchParams.get('code')
        if (error || !got) { send(400, 'Chưa đăng nhập', 'Đăng nhập HKB không thành công. Bạn có thể đóng tab này.'); fail(new Error(error === 'access_denied' ? 'Đã huỷ đăng nhập HKB' : `HKB từ chối đăng nhập (${error || 'không có mã'})`)); return }
        send(200, 'Đã kết nối Notidian với HKB', 'Bạn có thể đóng tab này và quay lại Notidian.')
        ok({ code: got, redirect })
      })
      server.on('error', fail)
      server.listen(0, '127.0.0.1', () => {
        const a = server!.address()
        redirect = `http://127.0.0.1:${typeof a === 'object' && a ? a.port : 0}/callback`
        const auth = new URL(`${origin}/oauth/authorize`)
        auth.search = new URLSearchParams({
          response_type: 'code', client_id: CLIENT_ID, redirect_uri: redirect, code_challenge: challenge,
          code_challenge_method: 'S256', state, scope: 'mcp'
        }).toString()
        opts.openExternal(auth.toString()).catch(fail)
      })
      timer = setTimeout(() => fail(new Error('Hết thời gian chờ đăng nhập HKB')), opts.timeoutMs ?? LOGIN_TIMEOUT)
      opts.signal?.addEventListener('abort', () => fail(new Error('Đã huỷ đăng nhập HKB')), { once: true })
    })
    const tokens = await tokenCall(origin, { grant_type: 'authorization_code', code: code.code, redirect_uri: code.redirect, code_verifier: verifier }, now)
    return { origin, ...tokens }
  } finally {
    clearTimeout(timer)
    // the answer page is already sent; idle keep-alive connections go now, a slow one when it ends
    server?.close()
    server?.closeIdleConnections?.()
  }
}

export function refresh(saved: Saved, now: () => number = Date.now): Promise<Tokens> {
  return tokenCall(saved.origin, { grant_type: 'refresh_token', refresh_token: saved.refresh }, now)
}

/** Ask HKB to forget the grant; never fails (the owner disconnects anyway). */
export async function revoke(saved: Saved): Promise<void> {
  await fetch(`${saved.origin}/oauth/revoke`, {
    method: 'POST',
    signal: AbortSignal.timeout(TOKEN_TIMEOUT),
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ client_id: CLIENT_ID, token: saved.refresh, token_type_hint: 'refresh_token' }).toString()
  }).catch(() => undefined)
}

/** How tokens are kept encrypted at rest (Electron safeStorage on the desktop). */
export interface Cipher { available(): boolean; encrypt(text: string): Buffer; decrypt(data: Buffer): string }

/**
 * The saved sign-in in one file of the machine's data folder, encrypted. Without encryption on this machine
 * (some Linux desktops) nothing is written: the sign-in lasts until the app closes.
 */
export function tokenStore(file: string, cipher: Cipher) {
  let memory: Saved | null = null
  // writes run one at a time, so a compare-and-set (`saveIf`, `clearIf`) cannot interleave with another write
  let queue: Promise<unknown> = Promise.resolve()
  const serial = <T>(run: () => Promise<T>): Promise<T> => {
    const next = queue.then(run, run)
    queue = next.catch(() => undefined)
    return next
  }
  // reads the file inside the queue only: a read beside a write or a clear could put an old sign-in back in memory
  async function loadNow(): Promise<Saved | null> {
    if (memory) return memory
    if (!cipher.available()) return null
    const data = await fs.readFile(file).catch(() => null)
    if (!data) return null
    try {
      const s = JSON.parse(cipher.decrypt(data)) as Saved
      return (memory = typeof s.access === 'string' && typeof s.refresh === 'string' && typeof s.origin === 'string' ? s : null)
    } catch { return null }
  }
  async function write(s: Saved): Promise<void> {
    if (cipher.available()) {
      await fs.mkdir(dirname(file), { recursive: true })
      // a temporary file of its own: two saves at once must not mix their bytes
      const tmp = `${file}.${process.pid}-${randomBytes(4).toString('hex')}.tmp`
      try {
        await fs.writeFile(tmp, cipher.encrypt(JSON.stringify(s)), { mode: 0o600 })
        await fs.rename(tmp, file)
      } catch (e) {
        await fs.rm(tmp, { force: true })
        throw e
      }
    }
    memory = s // only once it is on disk: a failed write leaves the sign-in that was there
  }
  async function wipe(): Promise<void> {
    memory = null
    await fs.rm(file, { force: true })
  }
  return {
    load: async (): Promise<Saved | null> => memory ?? serial(loadNow),
    save: (s: Saved): Promise<void> => serial(() => write(s)),
    /** Save only while the stored sign-in is still the one with this refresh token; false when it was replaced. */
    saveIf: (refresh: string, s: Saved): Promise<boolean> => serial(async () => {
      if ((await loadNow())?.refresh !== refresh) return false
      try {
        await write(s)
      } catch (e) {
        // HKB has already rotated the refresh token: the one stored is spent, so keep the new pair in memory for
        // this run rather than sign out at the next refresh (the next start asks to sign in again)
        memory = s
        console.warn('Không lưu được token HKB đã làm mới:', e)
      }
      return true
    }),
    clear: (): Promise<void> => serial(wipe),
    /** Clear only while the stored sign-in is still the one with this refresh token. */
    clearIf: (refresh: string): Promise<boolean> => serial(async () => {
      if ((await loadNow())?.refresh !== refresh) return false
      await wipe()
      return true
    }),
    persistent: () => cipher.available()
  }
}
export type TokenStore = ReturnType<typeof tokenStore>

/**
 * Access tokens for the HKB client: refreshed shortly before they expire, one refresh at a time (HKB rotates refresh
 * tokens and treats a reused one as spent, so two refreshes at once would sign the app out).
 */
export function tokenSource(store: TokenStore, opts: { now?: () => number; onNeedsLogin?: () => void; refresh?: typeof refresh } = {}) {
  const now = opts.now ?? Date.now
  const doRefresh = opts.refresh ?? refresh
  let running: Promise<string> | null = null
  const renew = (): Promise<string> => {
    running ??= (async () => {
      const s = await store.load()
      if (!s) throw new NeedsLogin('Chưa đăng nhập HKB')
      // a disconnect or another sign-in while the refresh ran replaces what was stored: that one wins, this answer
      // (tokens of a grant HKB has revoked, or its refusal) neither overwrites nor clears it
      try {
        const t = await doRefresh(s, now)
        if (await store.saveIf(s.refresh, { ...s, ...t })) return t.access
        const cur = await store.load()
        if (cur) return cur.access
        throw new NeedsLogin('Chưa đăng nhập HKB')
      } catch (e) {
        if (e instanceof NeedsLogin && (await store.clearIf(s.refresh))) opts.onNeedsLogin?.()
        throw e
      }
    })().finally(() => { running = null })
    return running
  }
  return {
    async get(): Promise<string> {
      if (running) return running
      const s = await store.load()
      if (!s) throw new NeedsLogin('Chưa đăng nhập HKB')
      return s.expiresAt - EARLY_MS > now() ? s.access : renew()
    },
    /** Wait for a refresh under way, so a disconnect or a new sign-in starts after it. */
    async settle(): Promise<void> { await running?.catch(() => undefined) },
    /** HKB refused this access token (revoked, expired early): the next `get` refreshes it. */
    async rejected(token: string): Promise<string> {
      if (running) return running
      const s = await store.load()
      if (s && s.access !== token) return s.access // another call already refreshed it
      return renew()
    }
  }
}
export type TokenSource = ReturnType<typeof tokenSource>
