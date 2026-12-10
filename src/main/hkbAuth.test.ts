import { describe, it, expect, afterEach, vi } from 'vitest'
import { mkdtempSync, mkdirSync, writeFileSync, existsSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { createHash } from 'crypto'
import { createServer, type Server, type ServerResponse } from 'http'
import type { AddressInfo } from 'net'
import { CLIENT_ID, NeedsLogin, checkHkb, login, tokenSource, tokenStore, type Cipher, type Saved } from './hkbAuth'
import { httpApi } from '../server/hkb'
import { hkbConnection, hkbOrigin, hkbWorkspaces } from './hkbDesktop'
import { createCore, type Host } from './core'

const plainCipher: Cipher = { available: () => true, encrypt: (t) => Buffer.from(t, 'utf8').reverse(), decrypt: (d) => Buffer.from(d).reverse().toString('utf8') }
const ver = (s: string) => createHash('sha256').update(s).digest('hex').slice(0, 12)

/** HKB's OAuth endpoints and /api/notidian/*, in memory (hant-copy kb_mcp_http.py, kb_notes_api.py). */
async function fakeHkb() {
  const codes = new Map<string, { challenge: string; redirect: string }>()
  const access = new Set<string>()
  const refresh = new Set<string>()
  const seen: { path: string; auth?: string }[] = []
  const revoked: string[] = []
  let n = 0
  let refusing = false
  const json = (res: ServerResponse, code: number, v: unknown) => { res.writeHead(code, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(v)) }
  const issue = () => {
    const a = `acc-${++n}`, r = `ref-${n}`
    access.add(a); refresh.add(r)
    return { access_token: a, refresh_token: r, expires_in: 3600, token_type: 'Bearer' }
  }
  const srv: Server = createServer((req, res) => {
    const url = new URL(req.url ?? '/', 'http://x')
    let raw = ''
    req.on('data', (c) => { raw += c })
    req.on('end', () => {
      seen.push({ path: url.pathname, auth: req.headers.authorization })
      const form = new URLSearchParams(raw)
      if (url.pathname === '/oauth/token') {
        if (form.get('client_id') !== CLIENT_ID) return json(res, 401, { error: 'invalid_client' })
        if (form.get('grant_type') === 'authorization_code') {
          const c = codes.get(form.get('code') ?? '')
          codes.delete(form.get('code') ?? '')
          const challenge = createHash('sha256').update(form.get('code_verifier') ?? '').digest('base64url')
          if (!c || c.challenge !== challenge || c.redirect !== form.get('redirect_uri')) return json(res, 400, { error: 'invalid_grant' })
          return json(res, 200, issue())
        }
        const r = form.get('refresh_token') ?? ''
        if (refusing || !refresh.delete(r)) return json(res, 400, { error: 'invalid_grant' })
        return json(res, 200, issue())
      }
      if (url.pathname === '/.well-known/oauth-authorization-server') {
        const o = `http://${req.headers.host}`
        return json(res, 200, { issuer: o, authorization_endpoint: `${o}/oauth/authorize`, token_endpoint: `${o}/oauth/token` })
      }
      if (url.pathname === '/oauth/revoke') { revoked.push(form.get('token') ?? ''); return json(res, 200, {}) }
      const token = (req.headers.authorization ?? '').replace(/^Bearer /, '')
      if (!access.has(token)) return json(res, 401, { error: 'invalid_token' })
      if (url.pathname === '/api/notidian/index') return json(res, 200, { docs: [{ path: 'knowledge/index.md', version: ver('# Mục lục\n') }], tasks: [], types: [], statuses: [], priorities: [], readonly: [] })
      if (url.pathname === '/api/notidian/fetch') return json(res, 200, { docs: [{ path: 'knowledge/index.md', body: '# Mục lục\n', version: ver('# Mục lục\n') }], tasks: [] })
      if (url.pathname === '/api/notidian/changes') return setTimeout(() => json(res, 200, { cursor: '1', docs: [], tasks: [] }), 50)
      json(res, 404, { error: 'nope' })
    })
  })
  await new Promise<void>((ok) => srv.listen(0, '127.0.0.1', ok))
  const origin = `http://127.0.0.1:${(srv.address() as AddressInfo).port}`
  return {
    origin, seen, revoked, access, refresh,
    refuse() { refusing = true },
    expire(token: string) { access.delete(token) },
    /** What HKB's login page does once the owner signed in: send the browser back with a code. */
    approve(authorizeUrl: string, opts: { state?: string; error?: string } = {}) {
      const u = new URL(authorizeUrl)
      const p = u.searchParams
      expect(u.origin + u.pathname).toBe(`${origin}/oauth/authorize`)
      expect(p.get('client_id')).toBe(CLIENT_ID)
      expect(p.get('code_challenge_method')).toBe('S256')
      expect(p.get('redirect_uri')).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/callback$/)
      const code = `code-${++n}`
      codes.set(code, { challenge: p.get('code_challenge')!, redirect: p.get('redirect_uri')! })
      const back = new URL(p.get('redirect_uri')!)
      back.searchParams.set('state', opts.state ?? p.get('state')!)
      if (opts.error) back.searchParams.set('error', opts.error)
      else back.searchParams.set('code', code)
      back.searchParams.set('iss', origin)
      return fetch(back)
    },
    close: () => new Promise<void>((ok) => { srv.closeAllConnections(); srv.close(() => ok()) })
  }
}

let hkb: Awaited<ReturnType<typeof fakeHkb>> | undefined
afterEach(async () => { await hkb?.close(); hkb = undefined })
const dir = () => mkdtempSync(join(tmpdir(), 'nhkb-'))

describe('HKB sign-in on the web (hant-notidian#102)', () => {
  it('opens HKB’s login page and trades the code it sends back to 127.0.0.1 for tokens (PKCE)', async () => {
    hkb = await fakeHkb()
    const h = hkb
    const saved = await login({
      origin: h.origin,
      openExternal: async (url) => {
        // an answer for another attempt is refused and does not end this one
        expect((await h.approve(url, { state: 'other' })).status).toBe(400)
        const page = await h.approve(url)
        expect(page.status).toBe(200)
        expect(await page.text()).toContain('Đã kết nối Notidian với HKB')
      }
    })
    expect(saved).toMatchObject({ origin: h.origin, access: expect.stringMatching(/^acc-/), refresh: expect.stringMatching(/^ref-/) })
    expect(saved.expiresAt).toBeGreaterThan(Date.now())
  })

  it('fails when the owner cancels on HKB’s page, or after the wait', async () => {
    hkb = await fakeHkb()
    const h = hkb
    await expect(login({ origin: h.origin, openExternal: async (url) => { await h.approve(url, { error: 'access_denied' }) } })).rejects.toThrow('Đã huỷ đăng nhập HKB')
    await expect(login({ origin: h.origin, openExternal: async () => undefined, timeoutMs: 50 })).rejects.toThrow('Hết thời gian')
    // an answer that names another server as its issuer is refused
    await expect(login({ origin: h.origin, openExternal: async (url) => {
      const u = new URL(url)
      const back = new URL(u.searchParams.get('redirect_uri')!)
      back.search = new URLSearchParams({ state: u.searchParams.get('state')!, code: 'x', iss: 'https://evil.example' }).toString()
      expect((await fetch(back)).status).toBe(400)
    } })).rejects.toThrow('máy chủ khác')
    const ctl = new AbortController()
    const p = login({ origin: h.origin, openExternal: async () => { setTimeout(() => ctl.abort(), 10) }, signal: ctl.signal })
    await expect(p).rejects.toThrow('Đã huỷ')
  })
})

describe('token store and source', () => {
  it('keeps the sign-in encrypted outside the workspace; without encryption only in memory', async () => {
    const d = dir()
    const s = tokenStore(join(d, 'hkb-signin.bin'), plainCipher)
    const saved: Saved = { origin: 'https://kb.example', access: 'a', refresh: 'r', expiresAt: 1 }
    await s.save(saved)
    expect(await tokenStore(join(d, 'hkb-signin.bin'), plainCipher).load()).toEqual(saved)
    const { readFileSync } = await import('fs')
    expect(readFileSync(join(d, 'hkb-signin.bin'), 'utf8')).not.toContain('"refresh"')
    await s.clear()
    expect(existsSync(join(d, 'hkb-signin.bin'))).toBe(false)
    const none = tokenStore(join(d, 'x.bin'), { ...plainCipher, available: () => false })
    await none.save(saved)
    expect(await none.load()).toEqual(saved)
    expect(existsSync(join(d, 'x.bin'))).toBe(false)
    writeFileSync(join(d, 'bad.bin'), 'not json')
    expect(await tokenStore(join(d, 'bad.bin'), plainCipher).load()).toBeNull()
  })

  it('refreshes before expiry, once for calls made together; a refused refresh signs out', async () => {
    let now = 1_000_000
    const s = tokenStore(join(dir(), 't.bin'), plainCipher)
    await s.save({ origin: 'https://kb.example', access: 'a0', refresh: 'r0', expiresAt: now + 3_600_000 })
    let refreshes = 0
    let fail = false
    let gone = 0
    const src = tokenSource(s, {
      now: () => now,
      onNeedsLogin: () => { gone++ },
      refresh: async (saved) => {
        refreshes++
        expect(saved.refresh).toBe(`r${refreshes - 1}`) // always the latest refresh token (HKB rotates them)
        await new Promise((ok) => setTimeout(ok, 20))
        if (fail) throw new NeedsLogin('hết')
        return { access: `a${refreshes}`, refresh: `r${refreshes}`, expiresAt: now + 3_600_000 }
      }
    })
    expect(await src.get()).toBe('a0')
    now += 3_590_000 // within a minute of expiry
    expect(await Promise.all([src.get(), src.get(), src.rejected('a0')])).toEqual(['a1', 'a1', 'a1'])
    expect(refreshes).toBe(1)
    expect(await src.rejected('a0')).toBe('a1') // already replaced: no second refresh
    expect(refreshes).toBe(1)
    fail = true
    await expect(src.rejected('a1')).rejects.toBeInstanceOf(NeedsLogin)
    expect(gone).toBe(1)
    expect(await s.load()).toBeNull()
    // signed out: a refused token asks to sign in again, and no refresh is tried
    await expect(src.rejected('a1')).rejects.toBeInstanceOf(NeedsLogin)
    expect(refreshes).toBe(2)
  })
})

describe('HKB client with OAuth tokens', () => {
  it('calls /api/notidian/* with a Bearer token, refreshing a refused one once', async () => {
    hkb = await fakeHkb()
    const h = hkb
    const saved = await login({ origin: h.origin, openExternal: async (url) => { await h.approve(url) } })
    const store = tokenStore(join(dir(), 't.bin'), plainCipher)
    await store.save(saved)
    const api = httpApi({ url: h.origin, token: tokenSource(store) })
    expect((await api.index()).docs[0].path).toBe('knowledge/index.md')
    expect(h.seen.at(-1)).toEqual({ path: '/api/notidian/index', auth: `Bearer ${saved.access}` })
    h.expire(saved.access) // revoked or expired early on HKB
    expect((await api.index()).docs).toHaveLength(1)
    expect(h.seen.slice(-3).map((x) => x.path)).toEqual(['/api/notidian/index', '/oauth/token', '/api/notidian/index'])
    expect((await store.load())!.access).not.toBe(saved.access)
  })
})

describe('HKB in the desktop app', () => {
  it('shows HKB/ in the open workspace once signed in, and takes it away on disconnect', async () => {
    hkb = await fakeHkb()
    const h = hkb
    const ws = dir()
    writeFileSync(join(ws, 'Riêng.md'), '# Riêng\n')
    const events: unknown[] = []
    const host: Host = {
      dataDir: dir(), who: () => 'đại ca', emit: (c, p) => events.push([c, p]),
      pickFile: async () => null, pickFolder: async () => null, saveFile: async () => null,
      openPath: async () => '', showItem: () => undefined,
      openExternal: async (url) => { await h.approve(url) }
    }
    const core = createCore(host)
    await core.open(ws, { remember: false })
    const plainHandlers = { ...core.handlers }
    const store = tokenStore(join(host.dataDir, 'hkb-signin.bin'), plainCipher)
    const conn = hkbConnection(core, host, store, { origin: h.origin })
    expect(conn.status()).toMatchObject({ available: true, state: 'off' })
    const st = await conn.login()
    expect(st).toMatchObject({ state: 'on' })
    expect(events).toContainEqual(['sync:event', { kind: 'files-changed' }])
    const names = async () => ((await core.handlers['pages:list']()) as { path: string; children?: { path: string }[] }[])
    await new Promise((ok) => setTimeout(ok, 100)) // the first read of HKB's index
    const tree = await names()
    expect(tree.map((n) => n.path)).toContain('HKB')
    expect(JSON.stringify(tree)).toContain('HKB/knowledge/index.md')
    const page = (await core.handlers['pages:read']('HKB/knowledge/index.md')) as { body: string }
    expect(page.body).toContain('Mục lục')
    expect(existsSync(join(ws, 'HKB'))).toBe(false) // nothing of HKB is written into the (OneDrive) folder

    // the sign-in is kept: a restart connects again without the browser
    const again = hkbConnection(createCore(host), host, tokenStore(join(host.dataDir, 'hkb-signin.bin'), plainCipher), { origin: h.origin })
    await again.resume()
    expect(again.status().state).toBe('on')
    again.close()

    const out = await conn.logout()
    expect(out.state).toBe('off')
    expect(h.revoked).toHaveLength(1)
    expect(await store.load()).toBeNull()
    expect(Object.keys(core.handlers).sort()).toEqual(Object.keys(plainHandlers).sort())
    for (const k of Object.keys(plainHandlers)) expect(core.handlers[k], k).toBe(plainHandlers[k])
    expect((await names()).map((n) => n.path)).not.toContain('HKB')
    core.close()
  })

  it('a sign-in HKB no longer accepts takes HKB/ away and asks to sign in again', async () => {
    hkb = await fakeHkb()
    const h = hkb
    const host: Host = {
      dataDir: dir(), who: () => 'đại ca', emit: () => undefined,
      pickFile: async () => null, pickFolder: async () => null, saveFile: async () => null,
      openPath: async () => '', showItem: () => undefined,
      openExternal: async (url) => { await h.approve(url) }
    }
    const core = createCore(host)
    await core.open(dir(), { remember: false })
    const store = tokenStore(join(host.dataDir, 's.bin'), plainCipher)
    const conn = hkbConnection(core, host, store, { origin: h.origin })
    await conn.login()
    const saved = (await store.load())!
    h.refuse()
    h.expire(saved.access)
    for (let i = 0; i < 50 && conn.status().state === 'on'; i++) await new Promise((ok) => setTimeout(ok, 20))
    expect(conn.status()).toMatchObject({ state: 'expired', error: expect.stringContaining('đăng nhập lại') })
    expect(await store.load()).toBeNull()
    conn.close()
    core.close()
  })

  it('a disconnect pressed while a sign-in finishes wins; a sign-in replaced or cancelled is revoked on HKB', async () => {
    hkb = await fakeHkb()
    const h = hkb
    const host: Host = {
      dataDir: dir(), who: () => 'đại ca', emit: () => undefined,
      pickFile: async () => null, pickFolder: async () => null, saveFile: async () => null,
      openPath: async () => '', showItem: () => undefined, openExternal: async () => undefined
    }
    const core = createCore(host)
    await core.open(dir(), { remember: false })
    const plainHandlers = { ...core.handlers }
    const store = tokenStore(join(host.dataDir, 's.bin'), plainCipher)
    let release!: () => void
    const conn = hkbConnection(core, host, store, {
      origin: h.origin,
      // the browser answered: tokens are back, then Disconnect is pressed before they are saved
      login: async () => { await new Promise<void>((ok) => { release = ok }); return { origin: h.origin, access: 'acc-x', refresh: 'ref-x', expiresAt: Date.now() + 3_600_000 } }
    })
    const signing = conn.login()
    expect(conn.status().state).toBe('connecting')
    const out = conn.logout()
    release()
    expect((await signing).state).toBe('off')
    expect((await out).state).toBe('off')
    expect(await store.load()).toBeNull()
    expect(h.revoked).toContain('ref-x') // HKB forgets the sign-in nobody wanted
    expect(Object.keys(core.handlers).sort()).toEqual(Object.keys(plainHandlers).sort())

    // signing in again over a sign-in revokes the old one
    let n = 0
    const again = hkbConnection(core, host, store, { origin: h.origin, login: async () => ({ origin: h.origin, access: `acc-${++n}`, refresh: `ref-new-${n}`, expiresAt: Date.now() + 3_600_000 }) })
    h.access.add('acc-1'); h.access.add('acc-2')
    expect((await again.login()).state).toBe('on')
    expect((await again.login()).state).toBe('on')
    expect(h.revoked).toContain('ref-new-1')
    expect((await store.load())!.refresh).toBe('ref-new-2')
    // after a disconnect, a late refusal from the old connection does not show "session expired"
    await again.logout()
    expect(again.status()).toMatchObject({ state: 'off' })
    expect(again.status().error).toBeUndefined()
    again.close()
    core.close()
  })

  it('a refresh under way neither brings back a disconnected sign-in nor clears a newer one', async () => {
    const s = tokenStore(join(dir(), 'r.bin'), plainCipher)
    await s.save({ origin: 'https://kb.example', access: 'a0', refresh: 'r0', expiresAt: 0 })
    let gone = 0
    let finish!: (fail: boolean) => void
    const src = tokenSource(s, {
      onNeedsLogin: () => { gone++ },
      refresh: async () => {
        const fail = await new Promise<boolean>((ok) => { finish = ok })
        if (fail) throw new NeedsLogin('hết')
        return { access: 'a1', refresh: 'r1', expiresAt: Date.now() + 3_600_000 }
      }
    })
    // disconnected while the refresh ran: its tokens are not saved
    let p = src.get()
    await new Promise((ok) => setTimeout(ok, 10))
    await s.clear()
    finish(false)
    await expect(p).rejects.toBeInstanceOf(NeedsLogin)
    expect(await s.load()).toBeNull()
    // signed in again while a refresh of the old sign-in ran: its refusal keeps the new one
    await s.save({ origin: 'https://kb.example', access: 'b0', refresh: 'q0', expiresAt: 0 })
    p = src.get()
    await new Promise((ok) => setTimeout(ok, 10))
    await s.save({ origin: 'https://kb.example', access: 'c0', refresh: 'new', expiresAt: Date.now() + 3_600_000 })
    finish(true)
    await expect(p).rejects.toBeInstanceOf(NeedsLogin)
    expect((await s.load())!.refresh).toBe('new')
    expect(gone).toBe(0)
  })

  it('a sign-in that cannot be saved ends with an error, is revoked, and keeps the sign-in before it', async () => {
    hkb = await fakeHkb()
    const h = hkb
    const host: Host = {
      dataDir: dir(), who: () => 'đại ca', emit: () => undefined,
      pickFile: async () => null, pickFolder: async () => null, saveFile: async () => null,
      openPath: async () => '', showItem: () => undefined, openExternal: async () => undefined
    }
    const core = createCore(host)
    let full = false // the disk fills up after the first sign-in
    const store = tokenStore(join(host.dataDir, 's.bin'), { ...plainCipher, encrypt: (t) => { if (full) throw new Error('đĩa đầy'); return plainCipher.encrypt(t) } })
    let n = 0
    const conn = hkbConnection(core, host, store, { origin: h.origin, login: async () => {
      // tokens HKB itself issued: the overlay's first calls must not refresh (and so clear) them
      const s = { origin: h.origin, access: `acc-s${++n}`, refresh: `ref-s${n}`, expiresAt: Date.now() + 3_600_000 }
      h.access.add(s.access); h.refresh.add(s.refresh)
      return s
    } })
    expect((await conn.login()).state).toBe('on')
    full = true
    const st = await conn.login()
    expect(st).toMatchObject({ state: 'on', error: expect.stringContaining('đĩa đầy') })
    expect(h.revoked).toContain('ref-s2')
    expect(h.revoked).not.toContain('ref-s1')
    expect((await store.load())!.refresh).toBe('ref-s1') // the sign-in before it, not the revoked one
    conn.close()
    core.close()
  })

  it('a refresh saves only over the sign-in it started from', async () => {
    const s = tokenStore(join(dir(), 'c.bin'), plainCipher)
    await s.save({ origin: 'o', access: 'a', refresh: 'r', expiresAt: 0 })
    expect(await s.saveIf('other', { origin: 'o', access: 'x', refresh: 'x', expiresAt: 0 })).toBe(false)
    expect((await s.load())!.refresh).toBe('r')
    expect(await s.saveIf('r', { origin: 'o', access: 'b', refresh: 'r2', expiresAt: 0 })).toBe(true)
    expect(await s.clearIf('r')).toBe(false)
    expect(await s.clearIf('r2')).toBe(true)
    expect(await s.load()).toBeNull()
  })

  it('a refreshed sign-in that cannot be written stays in memory: the stored refresh token is already spent', async () => {
    let full = false
    const file = join(dir(), 'f.bin')
    const s = tokenStore(file, { ...plainCipher, encrypt: (t) => { if (full) throw new Error('đĩa đầy'); return plainCipher.encrypt(t) } })
    await s.save({ origin: 'o', access: 'a', refresh: 'r', expiresAt: 0 })
    full = true
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    expect(await s.saveIf('r', { origin: 'o', access: 'b', refresh: 'r2', expiresAt: 0 })).toBe(true)
    warn.mockRestore()
    expect((await s.load())!.refresh).toBe('r2')
    await expect(s.save({ origin: 'o', access: 'c', refresh: 'r3', expiresAt: 0 })).rejects.toThrow('đĩa đầy') // a sign-in is not kept
    expect((await s.load())!.refresh).toBe('r2')
  })

  it('a read of the file beside a clear or a save does not bring the old sign-in back', async () => {
    const file = join(dir(), 'g.bin')
    for (let i = 0; i < 20; i++) {
      await tokenStore(file, plainCipher).save({ origin: 'o', access: 'a', refresh: 'r', expiresAt: 0 })
      let s = tokenStore(file, plainCipher) // a fresh start: nothing in memory yet
      const before = s.load()
      const clearing = s.clear()
      for (let k = 0; k < i; k++) await Promise.resolve()
      const during = s.load()
      await Promise.all([before, clearing])
      expect(await during).toBeNull()
      expect(await s.load()).toBeNull()
      await tokenStore(file, plainCipher).save({ origin: 'o', access: 'a', refresh: 'r', expiresAt: 0 })
      s = tokenStore(file, plainCipher)
      const saving = s.save({ origin: 'o', access: 'b', refresh: 'r2', expiresAt: 0 })
      for (let k = 0; k < i; k++) await new Promise((ok) => setImmediate(ok))
      const mid = s.load()
      await saving
      expect((await mid)!.refresh).toBe('r2')
      expect((await s.load())!.refresh).toBe('r2')
    }
  })

  it('a read after a failed save still finds the sign-in on disk', async () => {
    let full = false
    const file = join(dir(), 'h.bin')
    const cipher = { ...plainCipher, encrypt: (t: string) => { if (full) throw new Error('đĩa đầy'); return plainCipher.encrypt(t) } }
    await tokenStore(file, cipher).save({ origin: 'o', access: 'a', refresh: 'r', expiresAt: 0 })
    const s = tokenStore(file, cipher)
    full = true
    const saving = s.save({ origin: 'o', access: 'b', refresh: 'r2', expiresAt: 0 })
    const reading = s.load()
    await expect(saving).rejects.toThrow('đĩa đầy')
    expect((await reading)!.refresh).toBe('r')
  })
})

describe('HKB workspaces (hant-notidian#104)', () => {
  const setup = async () => {
    hkb = await fakeHkb()
    const h = hkb
    const host: Host = {
      dataDir: dir(), who: () => 'đại ca', emit: () => undefined,
      pickFile: async () => null, pickFolder: async () => null, saveFile: async () => null,
      openPath: async () => '', showItem: () => undefined,
      openExternal: async (url) => { await h.approve(url) }
    }
    const core = createCore(host)
    const spaces = hkbWorkspaces(core, host, { cipher: plainCipher })
    host.opened = (ws) => spaces.opened(ws)
    const names = async () => ((await core.handlers['pages:list']()) as { path: string }[]).map((n) => n.path)
    return { h, host, core, spaces, names }
  }

  it('takes the HKB address the owner types: https, or http on this machine only; the path is dropped', () => {
    expect(hkbOrigin(' kb.example.org/mcp ')).toBe('https://kb.example.org')
    expect(hkbOrigin('https://kb.example.org/notes?x=1')).toBe('https://kb.example.org')
    expect(hkbOrigin('http://127.0.0.1:8080')).toBe('http://127.0.0.1:8080')
    expect(() => hkbOrigin('http://kb.example.org')).toThrow('https://')
    expect(() => hkbOrigin('ftp://kb.example.org')).toThrow('https://')
    expect(() => hkbOrigin('https://u:p@kb.example.org')).toThrow()
    expect(() => hkbOrigin('   ')).toThrow('Nhập địa chỉ HKB')
  })

  it('opens no browser for an address where no HKB answers', async () => {
    const srv = createServer((_q, res) => { res.writeHead(200, { 'Content-Type': 'text/html' }); res.end('<html>a blog</html>') })
    await new Promise<void>((ok) => srv.listen(0, '127.0.0.1', ok))
    const origin = `http://127.0.0.1:${(srv.address() as AddressInfo).port}`
    const opened: string[] = []
    try {
      await expect(checkHkb(origin)).rejects.toThrow('Không thấy HKB')
      await expect(login({ origin, openExternal: async (u) => { opened.push(u) } })).rejects.toThrow('Không thấy HKB')
      expect(opened).toEqual([])
    } finally { srv.close() }
  })

  it('an added HKB is a workspace of its own: HKB/ shows only while it is open, and comes back without signing in', async () => {
    const { h, host, core, spaces, names } = await setup()
    const notes = dir()
    writeFileSync(join(notes, 'Riêng.md'), '# Riêng\n')
    await core.handlers['workspace:open'](notes)
    expect(await names()).not.toContain('HKB')

    const ws = await spaces.add(`${h.origin}/mcp`)
    expect(core.root()).toBe(notes) // signed in; the page opens it once it saved what is open
    expect(await core.handlers['workspace:recent']()).toEqual([notes, ws]) // in the switcher already
    expect(await names()).not.toContain('HKB')
    await core.handlers['workspace:open'](ws)
    expect(core.root()).toBe(ws)
    expect(ws.startsWith(join(host.dataDir, 'hkb'))).toBe(true) // the machine's data folder, never OneDrive
    expect(await spaces.originOf(ws)).toBe(h.origin)
    expect(spaces.status()).toMatchObject({ workspace: true, state: 'on', origin: h.origin })
    expect(await core.handlers['workspace:recent']()).toEqual([ws, notes])
    const locs = (await core.handlers['workspace:locations']()) as { path: string; hkb?: string }[]
    expect(locs.map((l) => l.path)).toEqual([ws, notes])
    await new Promise((ok) => setTimeout(ok, 100)) // the first read of HKB's index
    expect(await names()).toContain('HKB')
    expect(await names()).not.toContain('Riêng.md')

    await core.handlers['workspace:open'](notes) // back to the folder: no HKB there
    expect(spaces.status()).toMatchObject({ workspace: false })
    expect(await names()).not.toContain('HKB')
    expect(existsSync(join(notes, 'HKB'))).toBe(false)

    const logins = h.seen.filter((x) => x.path === '/oauth/token').length
    await core.handlers['workspace:open'](ws) // and to HKB again: the saved sign-in, no browser
    expect(spaces.status()).toMatchObject({ workspace: true, state: 'on' })
    await new Promise((ok) => setTimeout(ok, 100))
    expect(await names()).toContain('HKB')
    expect(h.seen.filter((x) => x.path === '/oauth/token').length).toBe(logins)

    // a restart: the HKB workspace is reopened with its sign-in
    const core2 = createCore(host)
    const spaces2 = hkbWorkspaces(core2, host, { cipher: plainCipher })
    host.opened = (w) => spaces2.opened(w)
    expect(await core2.openLast()).toBe(ws)
    expect(spaces2.status()).toMatchObject({ workspace: true, state: 'on' })
    spaces2.close()
    core2.close()
    spaces.close()
    core.close()
  })

  it('removing an HKB workspace from the list signs it out on HKB; signing out keeps it, asking to sign in', async () => {
    const { h, core, spaces, names } = await setup()
    const ws = await spaces.add(h.origin)
    await core.handlers['workspace:open'](ws)
    expect((await spaces.logout()).state).toBe('off')
    expect(h.revoked).toHaveLength(1)
    expect(await core.handlers['workspace:recent']()).toEqual([ws]) // still in the list
    expect(await names()).not.toContain('HKB')
    expect((await spaces.login()).state).toBe('on') // signs in again from the workspace
    await core.handlers['workspace:remove'](ws)
    expect(h.revoked).toHaveLength(2)
    await core.handlers['workspace:open'](ws) // opened again after removal: no sign-in left
    expect(spaces.status()).toMatchObject({ workspace: true, state: 'off' })
    spaces.close()
    core.close()
  })

  it('an ordinary folder named like an HKB workspace, outside the data folder, is not one', async () => {
    const { h, spaces } = await setup()
    const fake = dir()
    mkdirSync(join(fake, '.workspace'), { recursive: true })
    writeFileSync(join(fake, '.workspace', 'hkb.json'), JSON.stringify({ origin: h.origin }))
    expect(await spaces.originOf(fake)).toBeNull()
    spaces.close()
  })

  it('the one sign-in of the first desktop version becomes an HKB workspace at the end of the list', async () => {
    const { h, host, core, spaces } = await setup()
    const notes = dir()
    await core.handlers['workspace:open'](notes)
    const saved = await login({ origin: h.origin, openExternal: async (url) => { await h.approve(url) } })
    const old = join(host.dataDir, 'hkb-signin.bin')
    await tokenStore(old, plainCipher).save(saved)
    const { appendRecent } = await import('./recent')
    await spaces.migrate(old, plainCipher, (ws) => appendRecent(join(host.dataDir, 'recent.json'), ws))
    expect(existsSync(old)).toBe(false)
    const list = (await core.handlers['workspace:recent']()) as string[]
    expect(list[0]).toBe(notes) // the folder still opens first
    expect(await spaces.originOf(list[1]!)).toBe(h.origin)
    await core.handlers['workspace:open'](list[1])
    expect(spaces.status()).toMatchObject({ workspace: true, state: 'on' })
    spaces.close()
    core.close()
  })

  it('a cancel pressed while HKB is being checked opens no login page', async () => {
    hkb = await fakeHkb()
    const h = hkb
    const opened: string[] = []
    const ctl = new AbortController()
    const p = login({ origin: h.origin, openExternal: async (u) => { opened.push(u) }, signal: ctl.signal })
    ctl.abort() // before the metadata answer arrives
    await expect(p).rejects.toThrow('Đã huỷ')
    await new Promise((ok) => setTimeout(ok, 50))
    expect(opened).toEqual([])
  })

  it('an old sign-in this start cannot read (no keyring yet) is kept for a later start', async () => {
    const { host, spaces } = await setup()
    const old = join(host.dataDir, 'hkb-signin.bin')
    await tokenStore(old, plainCipher).save({ origin: 'https://kb.example.org', access: 'a', refresh: 'r', expiresAt: 0 })
    const remembered: string[] = []
    await spaces.migrate(old, { ...plainCipher, available: () => false }, async (ws) => { remembered.push(ws) })
    expect(existsSync(old)).toBe(true)
    expect(remembered).toEqual([])
    spaces.close()
  })

  it('adding an HKB that already has a sign-in fails when this sign-in is refused or cancelled', async () => {
    const { h, host, core, spaces } = await setup()
    await spaces.add(h.origin)
    host.openExternal = async (url) => { await h.approve(url, { error: 'access_denied' }) }
    await expect(spaces.add(h.origin)).rejects.toThrow('Đã huỷ')
    spaces.close()
    core.close()
  })
})
