import { describe, it, expect } from 'vitest'
import { slashQuery, filterCommands } from './Editor'

describe('slash menu', () => {
  it('opens only for a leading slash word', () => {
    expect(slashQuery('/')).toBe('')
    expect(slashQuery('/code')).toBe('code')
    expect(slashQuery('abc /code')).toBeNull()
    expect(slashQuery('/a b')).toBeNull()
    expect(slashQuery('')).toBeNull()
  })
  it('filters without diacritics', () => {
    expect(filterCommands('').length).toBeGreaterThan(5)
    expect(filterCommands('tieu de').map((c) => c.label)).toEqual(['Tiêu đề 1', 'Tiêu đề 2', 'Tiêu đề 3'])
    expect(filterCommands('code')[0].label).toBe('Khối code')
    expect(filterCommands('zzz')).toEqual([])
  })
})
