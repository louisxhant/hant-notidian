import { describe, it, expect } from 'vitest'
import { describeSync } from './syncNotice'

describe('describeSync', () => {
  it('points conflicts to the conflict screen', () => {
    const n = describeSync({ kind: 'conflicts', added: 2, total: 3 }, null, false)!
    expect(n.text).toMatch(/2 bản xung đột/)
    expect(n.action).toBe('conflicts')
  })
  it('stays quiet about other pages', () => {
    expect(describeSync({ kind: 'page-changed', path: 'B.md' }, 'A.md', false)).toBeNull()
  })
  it('offers a reload for the open page when nothing is unsaved', () => {
    expect(describeSync({ kind: 'page-changed', path: 'A.md' }, 'A.md', false)).toMatchObject({ action: 'reload', path: 'A.md' })
  })
  it('warns instead when the open page has unsaved edits', () => {
    const n = describeSync({ kind: 'page-changed', path: 'A.md' }, 'A.md', true)!
    expect(n.action).toBeUndefined()
    expect(n.warn).toBe(true)
    expect(n.text).toMatch(/ghi đè/)
  })
  it('describes cloud-only, downloaded and long paths', () => {
    expect(describeSync({ kind: 'cloud-only', files: ['a.md', 'b.md'] }, null, false)!.text).toMatch(/2 tệp chỉ còn trên đám mây/)
    expect(describeSync({ kind: 'downloaded', files: ['a.md'] }, null, false)!.text).toMatch(/1 tệp đã được tải/)
    expect(describeSync({ kind: 'long-path', paths: ['x'] }, null, false)!.action).toBe('settings')
    expect(describeSync({ kind: 'conflicts-cleared' }, null, false)!.text).toMatch(/hết xung đột/)
  })
  it('says nothing when HKB changed the open page and it reloads, and warns when it has unsaved edits (hant-notidian#86)', () => {
    expect(describeSync({ kind: 'page-changed', path: 'HKB/a.md', live: true }, 'HKB/a.md', false)).toBeNull()
    const n = describeSync({ kind: 'page-changed', path: 'HKB/a.md', live: true }, 'HKB/a.md', true)!
    expect(n).toMatchObject({ warn: true, path: 'HKB/a.md' })
    expect(n.action).toBeUndefined()
    expect(n.text).toMatch(/chọn giữ bản nào/)
  })
})
