import { describe, it, expect, beforeEach } from 'vitest'
import { mkdtempSync, writeFileSync, readFileSync, existsSync, mkdirSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { titleOf, fileNameFor, syncTitle } from './pageOps'

let root: string
beforeEach(() => { root = mkdtempSync(join(tmpdir(), 'title-')) })

describe('title follows file name', () => {
  it('reads the first-line heading, without markdown escapes', () => {
    expect(titleOf('\n# 2026-12-09 \[TNK\]BIM\n\nbody')).toBe('2026-12-09 [TNK]BIM')
    expect(titleOf('text first\n# Later')).toBeNull()
    expect(titleOf('## Not h1')).toBeNull()
  })
  it('makes a valid Windows file name', () => {
    expect(fileNameFor('a/b: c?')).toBe('a-b- c-')
    expect(fileNameFor('Trailing. ')).toBe('Trailing')
    expect(fileNameFor('...')).toBeNull()
  })
  it('renames the file to the title', async () => {
    writeFileSync(join(root, 'Untitled.md'), '# Họp tuần\n\nnội dung')
    expect(await syncTitle(root, 'Untitled.md')).toEqual({ path: 'Họp tuần.md', renamed: true })
    expect(existsSync(join(root, 'Họp tuần.md'))).toBe(true)
  })
  it('keeps the name when another page has it', async () => {
    writeFileSync(join(root, 'A.md'), '# B\n')
    writeFileSync(join(root, 'B.md'), 'other')
    expect(await syncTitle(root, 'A.md')).toEqual({ path: 'A.md', renamed: false, taken: true })
    expect(readFileSync(join(root, 'B.md'), 'utf8')).toBe('other')
  })
  it('leaves database rows alone and puts the title in the frontmatter of id-named pages', async () => {
    mkdirSync(join(root, 'Db'))
    writeFileSync(join(root, 'Db', 'schema.json'), '{}')
    writeFileSync(join(root, 'Db', 'r1.md'), '# Row title\n')
    expect((await syncTitle(root, 'Db/r1.md')).renamed).toBe(false)
    writeFileSync(join(root, 'page-abc123.md'), '# Tên\n')
    expect(await syncTitle(root, 'page-abc123.md')).toEqual({ path: 'page-abc123.md', renamed: false })
    expect(readFileSync(join(root, 'page-abc123.md'), 'utf8')).toContain('title: Tên')
  })
})
