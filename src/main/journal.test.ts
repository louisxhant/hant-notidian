import { describe, it, expect } from 'vitest'
import { journalPath } from './journal'

describe('journalPath', () => {
  it('uses the local date with zero padding', () => {
    expect(journalPath(new Date(2026, 0, 5, 23, 59))).toBe('Nhật ký/2026-01-05.md')
    expect(journalPath(new Date(2026, 11, 7, 0, 1))).toBe('Nhật ký/2026-12-07.md')
  })
})
