import { promises as fs } from 'fs'
import { dirname } from 'path'

const MAX = 8

/** Changes to the list run one at a time: a workspace opened while an HKB is added must not drop either. */
let chain: Promise<unknown> = Promise.resolve()
function change(file: string, next: (list: string[]) => string[]): Promise<string[]> {
  const run = chain.then(async () => {
    const list = next(await loadRecent(file))
    await fs.mkdir(dirname(file), { recursive: true })
    await fs.writeFile(file, JSON.stringify(list, null, 2), 'utf8')
    return list
  })
  chain = run.catch(() => undefined)
  return run
}

export async function loadRecent(file: string): Promise<string[]> {
  try {
    const v = JSON.parse(await fs.readFile(file, 'utf8'))
    return Array.isArray(v) ? v.filter((x) => typeof x === 'string').slice(0, MAX) : []
  } catch {
    return []
  }
}

/** Most recent first; the same folder is never listed twice (Windows paths ignore case). */
export function pushRecent(list: string[], ws: string): string[] {
  const key = (p: string) => p.toLowerCase()
  return [ws, ...list.filter((p) => key(p) !== key(ws))].slice(0, MAX)
}

export function addRecent(file: string, ws: string): Promise<string[]> {
  return change(file, (list) => pushRecent(list, ws))
}

/** Drop folders that no longer exist so the switcher never offers a dead entry. */
export async function existingOnly(list: string[]): Promise<string[]> {
  const ok: string[] = []
  for (const p of list) if (await fs.stat(p).then((s) => s.isDirectory(), () => false)) ok.push(p)
  return ok
}

/** Forget a workspace in the switcher. Its folder and files are left alone. */
export function removeRecent(file: string, ws: string): Promise<string[]> {
  return change(file, (list) => list.filter((p) => p.toLowerCase() !== ws.toLowerCase()))
}

/**
 * Put a workspace at the end of the switcher, leaving the one to reopen first as it is. A full list gives up its
 * last other entry, so the new one is always listed.
 */
export function appendRecent(file: string, ws: string): Promise<string[]> {
  return change(file, (list) => (list.some((p) => p.toLowerCase() === ws.toLowerCase()) ? list : [...list.slice(0, MAX - 1), ws]))
}
