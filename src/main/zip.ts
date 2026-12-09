import { deflateRawSync, inflateRawSync, crc32 } from 'zlib'
import { promises as fs } from 'fs'
import { dirname, join, resolve, relative, isAbsolute } from 'path'

/** Minimal ZIP reader/writer (deflate or stored, no zip64, no encryption): enough for workspaces and Notion exports. */
export interface ZipEntry { name: string; data: Buffer }

const u16 = (n: number) => { const b = Buffer.alloc(2); b.writeUInt16LE(n); return b }
const u32 = (n: number) => { const b = Buffer.alloc(4); b.writeUInt32LE(n >>> 0); return b }

function dosTime(d: Date): [number, number] {
  const time = (d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1)
  const date = (Math.max(d.getFullYear() - 1980, 0) << 9) | ((d.getMonth() + 1) << 5) | d.getDate()
  return [time, date]
}

export function makeZip(entries: ZipEntry[], when = new Date()): Buffer {
  const [t, d] = dosTime(when)
  const parts: Buffer[] = []
  const central: Buffer[] = []
  let offset = 0
  for (const e of entries) {
    const name = Buffer.from(e.name.replace(/\\/g, '/'), 'utf8')
    const deflated = deflateRawSync(e.data)
    const useDeflate = deflated.length < e.data.length
    const body = useDeflate ? deflated : e.data
    const crc = crc32(e.data)
    const common = [u16(20), u16(0x0800), u16(useDeflate ? 8 : 0), u16(t), u16(d), u32(crc), u32(body.length), u32(e.data.length), u16(name.length), u16(0)]
    const local = Buffer.concat([u32(0x04034b50), ...common, name, body])
    central.push(Buffer.concat([u32(0x02014b50), u16(20), ...common, u16(0), u16(0), u16(0), u32(0), u32(offset), name]))
    parts.push(local)
    offset += local.length
  }
  const cd = Buffer.concat(central)
  const end = Buffer.concat([u32(0x06054b50), u16(0), u16(0), u16(entries.length), u16(entries.length), u32(cd.length), u32(offset), u16(0)])
  return Buffer.concat([...parts, cd, end])
}

/** Read every file entry (directories skipped). Throws on a corrupt archive. */
export function readZip(buf: Buffer): ZipEntry[] {
  let eocd = -1
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 22 - 65535); i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) { eocd = i; break }
  }
  if (eocd < 0) throw new Error('Không phải file .zip hợp lệ')
  const count = buf.readUInt16LE(eocd + 10)
  let p = buf.readUInt32LE(eocd + 16)
  const out: ZipEntry[] = []
  for (let i = 0; i < count; i++) {
    if (buf.readUInt32LE(p) !== 0x02014b50) throw new Error('File .zip bị hỏng')
    const flags = buf.readUInt16LE(p + 8)
    const method = buf.readUInt16LE(p + 10)
    const csize = buf.readUInt32LE(p + 20)
    const nlen = buf.readUInt16LE(p + 28)
    const elen = buf.readUInt16LE(p + 30)
    const clen = buf.readUInt16LE(p + 32)
    const lho = buf.readUInt32LE(p + 42)
    const name = buf.toString(flags & 0x0800 ? 'utf8' : 'latin1', p + 46, p + 46 + nlen)
    p += 46 + nlen + elen + clen
    if (name.endsWith('/')) continue
    const lnlen = buf.readUInt16LE(lho + 26)
    const lelen = buf.readUInt16LE(lho + 28)
    const start = lho + 30 + lnlen + lelen
    const raw = buf.subarray(start, start + csize)
    if (method !== 0 && method !== 8) throw new Error(`Kiểu nén ${method} chưa được hỗ trợ`)
    out.push({ name, data: method === 8 ? inflateRawSync(raw) : Buffer.from(raw) })
  }
  return out
}

/** Zip entry names are untrusted: refuse anything that would land outside dest. */
export function safeEntryPath(dest: string, name: string): string | null {
  const p = resolve(dest, name.replace(/\\/g, '/'))
  const rel = relative(resolve(dest), p)
  return rel && !rel.startsWith('..') && !isAbsolute(rel) ? p : null
}

/**
 * Collect files under dir as zip entries (relative names, forward slashes). `skipFile` can leave out a
 * file after a look at it, e.g. a cloud-only one that reading would download.
 */
export async function collectFiles(dir: string, skip: (rel: string) => boolean, prefix = '', skipFile?: (full: string) => Promise<boolean>): Promise<ZipEntry[]> {
  const out: ZipEntry[] = []
  for (const e of await fs.readdir(join(dir, prefix), { withFileTypes: true })) {
    const rel = prefix ? `${prefix}/${e.name}` : e.name
    if (skip(rel)) continue
    if (e.isDirectory()) out.push(...(await collectFiles(dir, skip, rel, skipFile)))
    else if (e.isFile() && !(skipFile && (await skipFile(join(dir, rel))))) out.push({ name: rel, data: await fs.readFile(join(dir, rel)) })
  }
  return out
}

export async function extractTo(entries: ZipEntry[], dest: string, overwrite = false): Promise<number> {
  let n = 0
  for (const e of entries) {
    const p = safeEntryPath(dest, e.name)
    if (!p) continue
    if (!overwrite && (await fs.access(p).then(() => true, () => false))) continue
    await fs.mkdir(dirname(p), { recursive: true })
    await fs.writeFile(p, e.data)
    n++
  }
  return n
}
