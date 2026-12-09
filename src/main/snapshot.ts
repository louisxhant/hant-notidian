import { promises as fs } from 'fs'
import { join, basename } from 'path'
import { makeZip, readZip, collectFiles, extractTo } from './zip'
import { cloudScan } from './cloudfiles'

/** Weekly .zip copies of the workspace kept outside OneDrive. */
export const KEEP = 8
export const WEEK_MS = 7 * 24 * 3600 * 1000

export interface Snapshot { file: string; name: string; at: number; size: number }

const stamp = (d: Date) => {
  const p = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`
}
const NAME = /^snapshot-(\d{8})-(\d{6})\.zip$/

export async function listSnapshots(dir: string): Promise<Snapshot[]> {
  let names: string[]
  try { names = await fs.readdir(dir) } catch { return [] }
  const out: Snapshot[] = []
  for (const name of names.filter((n) => NAME.test(n))) {
    const st = await fs.stat(join(dir, name))
    out.push({ file: join(dir, name), name, at: st.mtimeMs, size: st.size })
  }
  return out.sort((a, b) => b.name.localeCompare(a.name))
}

/** Everything except the trash (it has its own 30-day restore). */
export const skipInSnapshot = (rel: string): boolean => rel === '.workspace/trash' || rel.startsWith('.workspace/trash/') || rel === 'node_modules'

export async function createSnapshot(root: string, dir: string, now = new Date()): Promise<Snapshot> {
  await fs.mkdir(dir, { recursive: true })
  // the weekly snapshot runs on its own: cloud-only files stay in the cloud and out of the zip
  const cloud = cloudScan(root)
  const files = await collectFiles(root, skipInSnapshot, '', (f) => cloud.isCloudOnly(f))
  const zip = makeZip(files, now)
  const file = join(dir, `snapshot-${stamp(now)}.zip`)
  const tmp = `${file}.tmp`
  await fs.writeFile(tmp, zip)
  await fs.rename(tmp, file)
  await prune(dir)
  const st = await fs.stat(file)
  return { file, name: basename(file), at: st.mtimeMs, size: st.size }
}

async function prune(dir: string): Promise<void> {
  for (const s of (await listSnapshots(dir)).slice(KEEP)) await fs.rm(s.file, { force: true })
}

/** Make a snapshot only if the newest one is older than a week. Returns it when created. */
export async function snapshotIfDue(root: string, dir: string, now = new Date()): Promise<Snapshot | null> {
  const [latest] = await listSnapshots(dir)
  if (latest && now.getTime() - latest.at < WEEK_MS) return null
  return createSnapshot(root, dir, now)
}

/** Restore into a NEW folder next to `parent`, never over the live workspace. */
export async function restoreSnapshot(file: string, parent: string, label: string): Promise<string> {
  const entries = readZip(await fs.readFile(file))
  let dest = join(parent, `${label}-khôi-phục`)
  for (let i = 2; await fs.access(dest).then(() => true, () => false); i++) dest = join(parent, `${label}-khôi-phục-${i}`)
  await fs.mkdir(dest, { recursive: true })
  await extractTo(entries, dest)
  return dest
}
