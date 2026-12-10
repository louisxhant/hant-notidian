import { describe, it, expect } from 'vitest'
import { touchesDb } from './liveDb'

describe('touchesDb', () => {
  it('matches changes of the database and its rows only', () => {
    expect(touchesDb({ kind: 'page-changed', path: 'HKB/Tasks/task-1.md', live: true }, 'HKB/Tasks')).toBe(true)
    expect(touchesDb({ kind: 'page-changed', path: 'HKB/Tasks' }, 'HKB/Tasks')).toBe(true)
    expect(touchesDb({ kind: 'page-changed', path: 'HKB/Tasks2/a.md' }, 'HKB/Tasks')).toBe(false)
    expect(touchesDb({ kind: 'files-changed' }, 'HKB/Tasks')).toBe(false)
    expect(touchesDb(null, 'HKB/Tasks')).toBe(false)
  })
})
