import { promises as fs } from 'fs'
import { join } from 'path'
import { sanitizeKeymap, overrides, DEFAULT_KEYMAP, type Keymap } from './keymap'

const file = (root: string) => join(root, '.workspace', 'keymap.json')

export async function readKeymap(root: string): Promise<Keymap> {
  try {
    return sanitizeKeymap(JSON.parse(await fs.readFile(file(root), 'utf8')))
  } catch {
    return { ...DEFAULT_KEYMAP }
  }
}

export async function writeKeymap(root: string, input: unknown): Promise<Keymap> {
  const map = sanitizeKeymap(input)
  await fs.mkdir(join(root, '.workspace'), { recursive: true })
  const tmp = `${file(root)}.${process.pid}.tmp`
  await fs.writeFile(tmp, JSON.stringify(overrides(map), null, 2) + '\n', 'utf8')
  await fs.rename(tmp, file(root))
  return map
}
