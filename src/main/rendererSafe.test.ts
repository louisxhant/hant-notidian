import { describe, it, expect } from 'vitest'
import { readFileSync } from 'fs'
import { join } from 'path'

// main-process modules that the renderer also bundles (through shared imports) must not touch
// `process` when they load: the renderer has none, and the whole window stays blank
describe('modules bundled into the renderer', () => {
  it('cloudfiles reads process only behind a typeof check at load', () => {
    const src = readFileSync(join(__dirname, 'cloudfiles.ts'), 'utf8')
    const top = src.split('\n').filter((l) => /^\s{0,2}\w+:\s*process\./.test(l))
    expect(top).toEqual([])
  })
})
