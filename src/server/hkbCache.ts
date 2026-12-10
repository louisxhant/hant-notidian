/**
 * What HKB holds, kept in memory and brought up to date by HKB's change feed (hant-notidian#86, #95). One cache per
 * kind of record (documents by path, tasks by id). Saves of this server and the feed's news can cross: a save in
 * flight wins over what the feed fetched meanwhile, and the record is read again once the save is done, so neither a
 * stale answer nor a change HKB made right after the save is lost.
 */

export interface Versioned { version: string | number }
export interface News<K, V extends Versioned> { key: K; version: V['version'] | null }

export interface Cache<K, V extends Versioned> {
  get(key: K): V | undefined
  set(key: K, value: V): void
  keys(): K[]
  /** Bring these records to the versions HKB has now (null: gone). */
  apply(news: News<K, V>[]): Promise<void>
  /** Read one record again (`own`: from inside its own save, still counted). */
  refresh(key: K, own?: boolean): Promise<void>
  /** Run a save of `key`: the feed leaves the record to it, and reads it again afterwards if news came meanwhile. */
  saving<T>(key: K, run: () => Promise<T>): Promise<T>
  start(): void
  stop(): void
}

const BATCH = 200

export function createCache<K, V extends Versioned>(opts: {
  /** The records HKB holds for these keys (a missing key is gone). */
  fetch(keys: K[]): Promise<{ key: K; value: V }[]>
  /** `before`: what the cache held (the record now is `get(key)`, undefined when gone). */
  onChange?: (key: K, before: V | undefined) => void
  log: (msg: string) => void
  retryMs?: number
}): Cache<K, V> {
  const changed = (k: K, before: V | undefined) => opts.onChange?.(k, before)
  const cache = new Map<K, V>()
  /** Saves in flight, by key: what the feed fetches meanwhile may be older than what the save puts in the cache. */
  const inFlight = new Map<K, number>()
  /** Records whose feed news was set aside for a save in flight: read again once it is done. */
  const recheck = new Set<K>()
  let stopped = true

  const refresh = async (key: K, own = false) => {
    const busy = () => (inFlight.get(key) ?? 0) > (own ? 1 : 0)
    if (busy()) { recheck.add(key); return }
    const asked = cache.get(key)?.version
    const got = (await opts.fetch([key])).find((d) => d.key === key)?.value
    if (busy() || cache.get(key)?.version !== asked) { recheck.add(key); return } // a save overtook it
    const before = cache.get(key)
    if (got && before?.version !== got.version) { cache.set(key, got); changed(key, before) }
    if (!got && cache.delete(key)) changed(key, before)
  }

  const apply = async (news: News<K, V>[]) => {
    const want: K[] = []
    for (const d of news) {
      if (d.version === null) {
        if (inFlight.has(d.key)) recheck.add(d.key) // the save may put it back in the cache: read again once it is done
        else { const before = cache.get(d.key); if (cache.delete(d.key)) changed(d.key, before) }
        continue
      }
      if (cache.get(d.key)?.version !== d.version) want.push(d.key)
    }
    for (let i = 0; i < want.length; i += BATCH) {
      const batch = want.slice(i, i + BATCH)
      const asked = new Map(batch.map((k) => [k, cache.get(k)?.version]))
      const got = await opts.fetch(batch)
      // a save of this server landed while HKB answered (or is still on its way): its version is the newer one, and
      // whatever HKB changed after it is reported by the next poll. So the page that saved never hears its own save.
      const moved = (k: K) => inFlight.has(k) || cache.get(k)?.version !== asked.get(k)
      const seen = new Set<K>()
      const again: K[] = []
      for (const { key, value } of got) {
        seen.add(key)
        if (moved(key)) { again.push(key); continue }
        const before = cache.get(key)
        if (before?.version === value.version) continue
        cache.set(key, value)
        changed(key, before)
      }
      // deleted between the feed and the fetch
      for (const k of batch) {
        if (seen.has(k)) continue
        const before = cache.get(k)
        if (moved(k)) again.push(k)
        else if (cache.delete(k)) changed(k, before)
      }
      // which of HKB's answer and the save is newer cannot be told from here, and the cursor moves past this news:
      // read those records again once no save of theirs runs, so a change made right after a save still shows
      for (const k of again) await refresh(k)
    }
  }

  /** Read a record again after a save, until HKB answers: the feed has moved past the news that asked for it. */
  const retry = new Map<K, ReturnType<typeof setTimeout>>() // one waiting retry per record
  const readAgain = (key: K, delay = opts.retryMs ?? 2000) => {
    clearTimeout(retry.get(key))
    retry.delete(key)
    if (stopped) { recheck.add(key); return } // read at the next start()
    recheck.delete(key)
    void refresh(key).catch((e: Error) => {
      recheck.add(key) // a save ending first, or the next start(), reads it again (and drops this retry)
      if (stopped) return
      opts.log(`lỗi đọc lại ${String(key)}: ${e.message}`)
      clearTimeout(retry.get(key)) // two reads failing together leave one retry, never an untracked one
      const t: ReturnType<typeof setTimeout> = setTimeout(() => {
        if (retry.get(key) === t) retry.delete(key)
        if (!stopped && !inFlight.has(key)) readAgain(key, Math.min(delay * 2, 30_000))
      }, delay)
      t.unref?.()
      retry.set(key, t)
    })
  }

  return {
    get: (k) => cache.get(k),
    set: (k, v) => { cache.set(k, v) },
    keys: () => [...cache.keys()],
    apply,
    refresh,
    async saving(key, run) {
      inFlight.set(key, (inFlight.get(key) ?? 0) + 1)
      try {
        return await run()
      } finally {
        const n = (inFlight.get(key) ?? 1) - 1
        if (n > 0) inFlight.set(key, n)
        else {
          inFlight.delete(key)
          if (recheck.has(key)) readAgain(key)
        }
      }
    },
    start() {
      if (!stopped) return
      stopped = false
      for (const k of [...recheck]) if (!inFlight.has(k)) readAgain(k) // left over from before a stop()
    },
    stop() {
      stopped = true
      for (const t of retry.values()) clearTimeout(t)
      retry.clear()
    }
  }
}
