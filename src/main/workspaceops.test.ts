import { describe, it, expect } from 'vitest'
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { oneDriveFolders, createWorkspace, copyWorkspace } from './workspaceops'

const tmp = () => mkdtempSync(join(tmpdir(), 'wo-'))

describe('workspace operations', () => {
  it('lists OneDrive folders once each', () => {
    expect(oneDriveFolders({ OneDrive: 'C:\\Users\\a\\OneDrive', OneDriveConsumer: 'c:\\users\\a\\onedrive', OneDriveCommercial: 'C:\\Users\\a\\OneDrive - Cty' })).toEqual(['C:\\Users\\a\\OneDrive', 'C:\\Users\\a\\OneDrive - Cty'])
    expect(oneDriveFolders({})).toEqual([])
  })
  it('creates a workspace folder, refusing a non-empty one and bad names', async () => {
    const parent = tmp()
    const ws = await createWorkspace(parent, ' Ghi chú ')
    expect(existsSync(ws)).toBe(true)
    await createWorkspace(parent, 'Ghi chú') // empty folder is fine to reuse
    writeFileSync(join(ws, 'x.md'), 'x')
    await expect(createWorkspace(parent, 'Ghi chú')).rejects.toThrow(/đã có sẵn/)
    await expect(createWorkspace(parent, '..')).rejects.toThrow()
  })
  it('copies everything including .workspace and keeps the original', async () => {
    const root = join(tmp(), 'Sổ tay')
    mkdirSync(join(root, 'Dự án'), { recursive: true })
    mkdirSync(join(root, '.workspace'))
    writeFileSync(join(root, 'Dự án', 'A.md'), 'nội dung')
    writeFileSync(join(root, '.workspace', 'config.json'), '{}')
    const dest = tmp()
    const moved = await copyWorkspace(root, dest)
    expect(moved).toBe(join(dest, 'Sổ tay'))
    expect(readFileSync(join(moved, 'Dự án', 'A.md'), 'utf8')).toBe('nội dung')
    expect(existsSync(join(moved, '.workspace', 'config.json'))).toBe(true)
    expect(existsSync(join(root, 'Dự án', 'A.md'))).toBe(true)
    await expect(copyWorkspace(root, dest)).rejects.toThrow(/Đã có/)
    await expect(copyWorkspace(root, join(root, 'Dự án'))).rejects.toThrow(/nằm trong/)
    await expect(copyWorkspace(root, join(root, '..backup'))).rejects.toThrow(/nằm trong/)
  })
})
