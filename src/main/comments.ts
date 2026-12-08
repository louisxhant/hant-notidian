import { promises as fs } from 'fs'
import { join } from 'path'
import matter from 'gray-matter'
import { safeJoin } from './workspace'

export interface Message {
  who: string
  when: string // ISO time
  text: string
  mentions?: string[] // names written as @name in the text
}

export interface Thread {
  id: string
  anchor: string // quoted text, or '' for the whole page
  resolved: boolean
  messages: Message[]
}

/**
 * Comments are kept out of the page body in .workspace/comments/<page-id>.json. The page-id is an `id:` line
 * in the page's frontmatter (added the first time the page gets a comment), so renaming or moving the page
 * keeps its comments. Older files named after the path are still read, and move to the id file on the next save.
 */
const dir = (root: string) => join(root, '.workspace', 'comments')
const legacyFile = (root: string, page: string) => join(dir(root), `${page.replace(/\.md$/, '').split('/').join('__')}.json`)
const ID_OK = /^[A-Za-z0-9_-]{4,64}$/

async function pageId(root: string, page: string, create: boolean): Promise<string | null> {
  const file = safeJoin(root, page) // also validates the page path stays inside the workspace
  let raw: string
  try { raw = await fs.readFile(file, 'utf8') } catch { return null }
  const parsed = matter(raw)
  const have = parsed.data['id']
  if (typeof have === 'string' && ID_OK.test(have)) return have
  if (!create) return null
  const id = `pg-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`
  const tmp = `${file}.${process.pid}.tmp`
  await fs.writeFile(tmp, matter.stringify(parsed.content, { ...parsed.data, id }), 'utf8')
  await fs.rename(tmp, file)
  return id
}

async function readJson(f: string): Promise<Thread[] | null> {
  try {
    return JSON.parse(await fs.readFile(f, 'utf8')) as Thread[]
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return null
    throw e
  }
}

export async function listThreads(root: string, page: string): Promise<Thread[]> {
  const id = await pageId(root, page, false)
  return (id ? await readJson(join(dir(root), `${id}.json`)) : null) ?? (await readJson(legacyFile(root, page))) ?? []
}

async function save(root: string, page: string, threads: Thread[]): Promise<void> {
  const id = await pageId(root, page, true)
  const f = id ? join(dir(root), `${id}.json`) : legacyFile(root, page) // a page that cannot be read keeps the old name
  await fs.mkdir(join(f, '..'), { recursive: true })
  const tmp = `${f}.${process.pid}.tmp`
  await fs.writeFile(tmp, JSON.stringify(threads, null, 2) + '\n', 'utf8')
  await fs.rename(tmp, f)
  if (id) await fs.rm(legacyFile(root, page), { force: true })
}

const clean = (t: string) => t.trim()

/** Names written as @name (letters incl. Vietnamese, digits, . _ -), without the @, in order, no duplicates. */
export function parseMentions(text: string): string[] {
  const names = [...text.matchAll(/(?<![\p{L}\p{N}])@([\p{L}\p{N}][\p{L}\p{N}._-]*)/gu)].map((m) => m[1].replace(/[._-]+$/, ''))
  return [...new Set(names)]
}

/** The form of an account name that can follow "@": "Jane Doe" -> "Jane-Doe". */
export function handle(name: string): string {
  return name.replace(/[^\p{L}\p{N}._-]+/gu, '-').replace(/^[._-]+|[._-]+$/g, '')
}

/** Everyone who wrote or was mentioned in these threads: suggestions for @ completion. */
export function knownPeople(threads: Thread[]): string[] {
  const set = new Set<string>()
  for (const t of threads) for (const m of t.messages) { set.add(handle(m.who)); for (const n of m.mentions ?? parseMentions(m.text)) set.add(n) }
  return [...set].sort((a, b) => a.localeCompare(b, 'vi'))
}

const message = (who: string, text: string): Message => ({ who, when: new Date().toISOString(), text: clean(text), mentions: parseMentions(text) })

export async function addThread(root: string, page: string, anchor: string, text: string, who: string): Promise<Thread[]> {
  if (!clean(text)) throw new Error('Bình luận không được để trống')
  const threads = await listThreads(root, page)
  const id = `t-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`
  threads.push({ id, anchor: anchor.trim().slice(0, 200), resolved: false, messages: [message(who, text)] })
  await save(root, page, threads)
  return threads
}

export async function reply(root: string, page: string, id: string, text: string, who: string): Promise<Thread[]> {
  if (!clean(text)) throw new Error('Bình luận không được để trống')
  const threads = await listThreads(root, page)
  const t = threads.find((x) => x.id === id)
  if (!t) throw new Error('Không tìm thấy luồng bình luận')
  t.messages.push(message(who, text))
  await save(root, page, threads)
  return threads
}

export async function setResolved(root: string, page: string, id: string, resolved: boolean): Promise<Thread[]> {
  const threads = await listThreads(root, page)
  const t = threads.find((x) => x.id === id)
  if (!t) throw new Error('Không tìm thấy luồng bình luận')
  t.resolved = resolved
  await save(root, page, threads)
  return threads
}
