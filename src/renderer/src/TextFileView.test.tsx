// @vitest-environment jsdom
import { describe, it, expect, afterEach, vi, beforeEach } from 'vitest'
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { TextFileView, type TextCtl } from './TextFileView'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

let root: Root | null = null
let ctl: TextCtl | null = null
const FMT = { bom: false, crlf: false }
const api = { readText: vi.fn(), writeText: vi.fn(), createFile: vi.fn() }
beforeEach(() => {
  api.readText.mockReset().mockResolvedValue({ text: 'cũ', mtime: 1, bom: false, crlf: false })
  api.writeText.mockReset().mockResolvedValue(2)
  api.createFile.mockReset().mockImplementation(async (p: string) => p)
  ;(window as unknown as { api: typeof api }).api = api
})
afterEach(() => { act(() => root?.unmount()); root = null; document.body.innerHTML = '' })

async function show(path = 'a/ghi.txt') {
  const el = document.createElement('div')
  document.body.appendChild(el)
  root = createRoot(el)
  await act(async () => root!.render(<TextFileView path={path} debounceMs={10_000} register={(c) => { ctl = c }} onOpenExternal={() => undefined} />))
  return el.querySelector('textarea')!
}
function type(ta: HTMLTextAreaElement, value: string) {
  const set = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!
  act(() => { set.call(ta, value); ta.dispatchEvent(new Event('input', { bubbles: true })) })
}

describe('text file view', () => {
  it('saves what was typed with the version it started from', async () => {
    const ta = await show()
    type(ta, 'mới')
    await act(() => ctl!.flush())
    expect(api.writeText).toHaveBeenCalledWith('a/ghi.txt', 'mới', 1, false, FMT)
  })
  it('picks up a version another machine wrote, looking every few seconds', async () => {
    vi.useFakeTimers()
    try {
      const ta = await show()
      api.readText.mockResolvedValue({ text: 'từ máy khác', mtime: 5, bom: false, crlf: false })
      await act(async () => { await vi.advanceTimersByTimeAsync(5000) })
      expect(ta.value).toBe('từ máy khác')
      type(ta, 'đang gõ')
      api.readText.mockResolvedValue({ text: 'lần nữa', mtime: 6, bom: false, crlf: false })
      await act(async () => { await vi.advanceTimersByTimeAsync(5000) })
      expect(ta.value).toBe('đang gõ') // unsaved typing is never replaced
    } finally { vi.useRealTimers() }
  })
  it('keeps the editor when a look in the background fails for a moment', async () => {
    const ta = await show()
    api.readText.mockRejectedValueOnce(new Error('mất kết nối'))
    await act(async () => { ctl!.changed(); await Promise.resolve() })
    await act(async () => undefined)
    expect(document.querySelector('textarea')).toBe(ta)
    expect(ta.value).toBe('cũ')
  })
  it('drops unsaved text when the file goes to the trash', async () => {
    const ta = await show()
    type(ta, 'mới')
    ctl!.discard()
    act(() => root!.unmount()); root = null
    expect(api.writeText).not.toHaveBeenCalled()
  })
  it('blocks typing during a move and saves under the new path after it', async () => {
    const ta = await show()
    type(ta, 'mới')
    act(() => ctl!.pause())
    expect(ta.readOnly).toBe(true)
    await act(() => ctl!.flush()) // nothing is written while the file is moving
    expect(api.writeText).not.toHaveBeenCalled()
    act(() => ctl!.moved('a', 'b'))
    expect(ta.readOnly).toBe(false)
    await act(() => ctl!.flush())
    expect(api.writeText).toHaveBeenCalledWith('b/ghi.txt', 'mới', 1, false, FMT)
  })
  it('before a move, saves what is still unsaved where the file is now and blocks typing until it ends', async () => {
    let finish!: (v: number) => void
    api.writeText.mockImplementationOnce(() => new Promise((r) => { finish = r }))
    const ta = await show()
    type(ta, 'abc')
    const first = ctl!.flush() // the move's own flush: its write is in flight
    type(ta, 'abcdef') // typed meanwhile
    let frozen = false
    const freeze = ctl!.freeze().then(() => { frozen = true })
    type(ta, 'abcdefg') // ignored: typing is blocked from the freeze on
    await act(async () => { finish(2); await first; await freeze })
    expect(frozen).toBe(true)
    expect(api.writeText).toHaveBeenLastCalledWith('a/ghi.txt', 'abcdef', 2, false, FMT) // at the old path, before the rename
    expect(ta.readOnly).toBe(true)
    act(() => ctl!.moved('a', 'b'))
    expect(ta.readOnly).toBe(false)
  })
  it('a failed save before a move rejects the freeze and leaves the file editable', async () => {
    api.writeText.mockRejectedValueOnce(new Error('ổ đĩa đầy'))
    const ta = await show()
    type(ta, 'mới')
    await expect(act(() => ctl!.freeze())).rejects.toThrow(/ổ đĩa đầy/)
    expect(ta.readOnly).toBe(false)
  })
  it('text typed after a move ends, before the new path is shown, is saved at the new path', async () => {
    const ta = await show()
    act(() => ctl!.pause())
    act(() => ctl!.moved('a', 'b'))
    type(ta, 'gõ ngay')
    await act(() => ctl!.flush())
    expect(api.writeText).toHaveBeenCalledWith('b/ghi.txt', 'gõ ngay', 1, false, FMT)
  })
  it('asks which version to keep when the file changed on disk', async () => {
    api.writeText.mockRejectedValueOnce(new Error('CHANGED_ON_DISK: đã sửa ở nơi khác'))
    const ta = await show()
    type(ta, 'của tôi')
    // the app must not leave (or switch workspace) until the user chooses
    await expect(act(() => ctl!.flush())).rejects.toThrow(/sửa ở nơi khác/)
    await act(async () => undefined)
    const keep = [...document.querySelectorAll('button')].find((b) => b.textContent === 'Giữ bản của tôi')!
    expect(keep).toBeTruthy()
    await act(async () => keep.click())
    expect(api.writeText).toHaveBeenLastCalledWith('a/ghi.txt', 'của tôi', 1, true, FMT)
  })
  it('keeps the text beside the file when it closes during such a conflict', async () => {
    api.writeText.mockRejectedValueOnce(new Error('CHANGED_ON_DISK'))
    const ta = await show()
    type(ta, 'của tôi')
    act(() => root!.unmount()); root = null
    await vi.waitFor(() => expect(api.createFile).toHaveBeenCalled())
    expect(api.createFile.mock.calls[0][0]).toMatch(/^a\/ghi \(bản chưa lưu \w+\)\.txt$/)
    await vi.waitFor(() => expect(api.writeText).toHaveBeenLastCalledWith(api.createFile.mock.calls[0][0], 'của tôi', undefined, false, FMT))
  })
  it('reloads a version changed on disk only when nothing is unsaved', async () => {
    const ta = await show()
    api.readText.mockResolvedValue({ text: 'từ máy khác', mtime: 3, bom: false, crlf: false })
    await act(async () => ctl!.changed())
    expect(ta.value).toBe('từ máy khác')
    type(ta, 'đang gõ')
    api.readText.mockResolvedValue({ text: 'lần nữa', mtime: 4, bom: false, crlf: false })
    await act(async () => ctl!.changed())
    expect(ta.value).toBe('đang gõ')
  })
  it('a reload begun while a save runs does not replace the text', async () => {
    const ta = await show()
    type(ta, 'mới')
    let finish!: (v: number) => void
    api.writeText.mockImplementationOnce(() => new Promise<number>((ok) => { finish = ok }))
    const saving = ctl!.flush()
    api.readText.mockResolvedValue({ text: 'cũ', mtime: 1, bom: false, crlf: false }) // read before the save's rename landed
    await act(async () => ctl!.changed())
    expect(api.readText).toHaveBeenCalledTimes(1) // not even started while the save runs
    await act(async () => { finish(5); await saving })
    expect(ta.value).toBe('mới')
    type(ta, 'mới nữa')
    await act(() => ctl!.flush())
    expect(api.writeText).toHaveBeenLastCalledWith('a/ghi.txt', 'mới nữa', 5, false, FMT) // the base is the version just saved
  })
  it('a failed save keeps the text, stops the app from leaving, and is tried again', async () => {
    const ta = await show()
    type(ta, 'mới')
    api.writeText.mockRejectedValueOnce(new Error('EBUSY: resource busy'))
    await expect(act(() => ctl!.flush())).rejects.toThrow(/EBUSY/)
    await act(async () => undefined) // let the status line render
    expect(document.body.textContent).toContain('Lỗi lưu')
    await act(() => ctl!.flush())
    expect(api.writeText).toHaveBeenLastCalledWith('a/ghi.txt', 'mới', 1, false, FMT)
  })
  it('waits for a save already running before the app moves the file', async () => {
    const ta = await show()
    type(ta, 'mới')
    let finish!: (v: number) => void
    api.writeText.mockImplementationOnce(() => new Promise<number>((ok) => { finish = ok }))
    const first = ctl!.flush() // e.g. the debounce fired just before a drag
    let flushed = false
    const second = ctl!.flush().then(() => { flushed = true })
    await act(async () => undefined)
    expect(flushed).toBe(false) // the app's flush (before moving) is still waiting for the write
    await act(async () => { finish(2); await first; await second })
    expect(flushed).toBe(true)
  })
  it('writes the file back with the BOM and line endings it had', async () => {
    api.readText.mockResolvedValue({ text: 'a;b\nc;d', mtime: 1, bom: true, crlf: true })
    const ta = await show('x.csv')
    type(ta, 'a;b\nc;e')
    await act(() => ctl!.flush())
    expect(api.writeText).toHaveBeenLastCalledWith('x.csv', 'a;b\nc;e', 1, false, { bom: true, crlf: true })
  })
  it('only shows a file it could not write back unchanged', async () => {
    api.readText.mockResolvedValue({ text: 'a\nb', mtime: 1, bom: false, crlf: false, readOnly: 'Tệp có kiểu xuống dòng lẫn lộn (CRLF/LF/CR): chỉ xem trong app, sửa bằng ứng dụng khác để giữ nguyên tệp.' })
    const ta = await show('mix.log')
    expect(ta.readOnly).toBe(true)
    type(ta, 'đổi')
    await act(() => ctl!.flush())
    expect(api.writeText).not.toHaveBeenCalled()
  })
  it('a save that keeps failing can be kept as a copy or dropped, so the user is never stuck', async () => {
    const ta = await show()
    type(ta, 'mới')
    api.writeText.mockRejectedValue(new Error('EPERM: operation not permitted'))
    await expect(act(() => ctl!.flush())).rejects.toThrow(/EPERM/)
    await act(async () => undefined)
    const btn = (label: string) => [...document.querySelectorAll('button')].find((b) => b.textContent === label)!
    expect(btn('Thử lại')).toBeTruthy()
    api.writeText.mockReset().mockResolvedValue(9)
    await act(async () => btn('Lưu thành bản sao').click())
    expect(api.createFile.mock.calls[0][0]).toMatch(/^a\/ghi \(bản chưa lưu \w+\)\.txt$/)
    await act(() => ctl!.flush()) // nothing left to save: the app may leave
    expect(api.writeText).toHaveBeenCalledTimes(1) // only the copy was written
  })
  it('dropping the failed edit reloads the file', async () => {
    const ta = await show()
    type(ta, 'mới')
    api.writeText.mockRejectedValue(new Error('ENOENT: no such file'))
    await expect(act(() => ctl!.flush())).rejects.toThrow(/ENOENT/)
    await act(async () => undefined)
    api.readText.mockResolvedValue({ text: 'trên đĩa', mtime: 7, bom: false, crlf: false })
    await act(async () => [...document.querySelectorAll('button')].find((b) => b.textContent === 'Bỏ thay đổi')!.click())
    expect(ta.value).toBe('trên đĩa')
    await act(() => ctl!.flush())
  })
})
