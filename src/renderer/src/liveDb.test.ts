import { describe, it, expect } from 'vitest'
import { newRowValues, touchesDb } from './liveDb'

describe('touchesDb', () => {
  it('matches changes of the database and its rows only', () => {
    expect(touchesDb({ kind: 'page-changed', path: 'HKB/Tasks/task-1.md', live: true }, 'HKB/Tasks')).toBe(true)
    expect(touchesDb({ kind: 'page-changed', path: 'HKB/Tasks' }, 'HKB/Tasks')).toBe(true)
    expect(touchesDb({ kind: 'page-changed', path: 'HKB/Tasks2/a.md' }, 'HKB/Tasks')).toBe(false)
    expect(touchesDb({ kind: 'files-changed' }, 'HKB/Tasks')).toBe(false)
    expect(touchesDb(null, 'HKB/Tasks')).toBe(false)
  })
})

describe('newRowValues', () => {
  it('asks a name for a new HKB task only, and creates nothing without one', async () => {
    const ask = (v: string | null) => async () => v
    expect(await newRowValues('Notes/Việc', undefined, ask(null))).toBeUndefined()
    expect(await newRowValues('HKB/Tasks', { title: 'Có rồi' }, ask(null))).toEqual({ title: 'Có rồi' })
    expect(await newRowValues('HKB/Tasks', { due: '2026-12-11' }, ask(' Gọi khách '))).toEqual({ due: '2026-12-11', title: 'Gọi khách' })
    expect(await newRowValues('HKB/Tasks', undefined, ask('  '))).toBeNull()
    expect(await newRowValues('HKB/Tasks', undefined, ask(null))).toBeNull()
  })
})
