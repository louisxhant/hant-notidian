import { describe, it, expect } from 'vitest'
import { promises as fs } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import matter from 'gray-matter'
import { createDatabase, addRow, updateSchema, renameColumnKey } from './databases'
import { saveRowTemplate } from './dbtools'
import { localToday } from './dbquery'
import { reservedReason, sanitizeKeymap } from './keymap'

const temp = () => fs.mkdtemp(join(tmpdir(), 'ntd-'))

describe('database review fixes', () => {
  it('saves typed column defaults in a row template', async () => {
    const root = await temp()
    const path = await createDatabase(root, { name: 'A', columns: [
      { id: 'title', name: 'Tên', type: 'text' },
      { id: 'done', name: 'Xong', type: 'checkbox', default: 'false' },
      { id: 'n', name: 'Số', type: 'number', default: '3' }
    ] })
    await saveRowTemplate(root, path, 'm')
    const data = matter(await fs.readFile(join(root, path, '_templates', 'm.md'), 'utf8')).data
    expect(data).toEqual({ done: false, n: 3 })
  })

  it('refuses a key rename that would overwrite values of a removed column', async () => {
    const root = await temp()
    const a = { id: 'a', name: 'A', type: 'text' as const }
    const path = await createDatabase(root, { name: 'B', columns: [a, { id: 'b', name: 'B', type: 'text' }] })
    const row = await addRow(root, path, undefined, { a: 'một', b: 'hai' })
    await updateSchema(root, path, [a])
    await expect(renameColumnKey(root, path, 'a', 'b')).rejects.toThrow('khoá b')
    const data = matter(await fs.readFile(join(root, path, `${row.id}.md`), 'utf8')).data
    expect(data).toEqual({ a: 'một', b: 'hai' })
  })

  it('renames the key in saved row templates too', async () => {
    const root = await temp()
    const path = await createDatabase(root, { name: 'C', columns: [{ id: 'a', name: 'A', type: 'text', default: 'x' }] })
    await saveRowTemplate(root, path, 'm')
    await renameColumnKey(root, path, 'a', 'b')
    const data = matter(await fs.readFile(join(root, path, '_templates', 'm.md'), 'utf8')).data
    expect(data).toEqual({ b: 'x' })
    expect((await addRow(root, path, 'm')).values).toEqual({ b: 'x' })
  })

  it('does not let a shortcut take a workspace switching key', () => {
    expect(reservedReason('Mod-1')).toMatch(/workspace/)
    expect(sanitizeKeymap({ search: 'Mod-9' }).search).toBe('Mod-k')
  })

  it('takes today from the local calendar', () => {
    expect(localToday(new Date(2026, 11, 8, 0, 30))).toBe('2026-12-08')
  })
})
