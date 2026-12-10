import { promises as fs } from 'fs'
import { dirname } from 'path'

const MAX = 8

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

export async function addRecent(file: string, ws: string): Promise<string[]> {
  const next = pushRecent(await loadRecent(file), ws)
  await fs.mkdir(dirname(file), { recursive: true })
  await fs.writeFile(file, JSON.stringify(next, null, 2), 'utf8')
  return next
}

/** Drop folders that no longer exist so the switcher never offers a dead entry. */
export async function existingOnly(list: string[]): Promise<string[]> {
  const ok: string[] = []
  for (const p of list) if (await fs.stat(p).then((s) => s.isDirectory(), () => false)) ok.push(p)
  return ok
}

/** Forget a workspace in the switcher. Its folder and files are left alone. */
export async function removeRecent(file: string, ws: string): Promise<string[]> {
  const next = (await loadRecent(file)).filter((p) => p.toLowerCase() !== ws.toLowerCase())
  await fs.mkdir(dirname(file), { recursive: true })
  await fs.writeFile(file, JSON.stringify(next, null, 2), 'utf8')
  return next
}

/** Put a workspace at the end of the switcher, leaving the one to reopen first as it is. */
export async function appendRecent(file: string, ws: string): Promise<string[]> {
  const list = await loadRecent(file)
  if (list.some((p) => p.toLowerCase() === ws.toLowerCase())) return list
  const next = [...list, ws].slice(0, MAX)
  await fs.mkdir(dirname(file), { recursive: true })
  await fs.writeFile(file, JSON.stringify(next, null, 2), 'utf8')
  return next
}
