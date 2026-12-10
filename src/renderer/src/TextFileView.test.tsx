// @vitest-environment jsdom
import { describe, it, expect, afterEach, vi, beforeEach } from 'vitest'
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { TextFileView, type TextCtl } from './TextFileView'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

let root: Root | null = null
let ctl: TextCtl | null = null
const api = { readText: vi.fn(), writeText: vi.fn(), createFile: vi.fn() }
beforeEach(() => {
  api.readText.mockReset().mockResolvedValue({ text: 'cũ', mtime: 1 })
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
    expect(api.writeText).toHaveBeenCalledWith('a/ghi.txt', 'mới', 1, false)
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
    expect(api.writeText).toHaveBeenCalledWith('b/ghi.txt', 'mới', 1, false)
  })
  it('asks which version to keep when the file changed on disk', async () => {
    api.writeText.mockRejectedValueOnce(new Error('CHANGED_ON_DISK: đã sửa ở nơi khác'))
    const ta = await show()
    type(ta, 'của tôi')
    await act(() => ctl!.flush())
    const keep = [...document.querySelectorAll('button')].find((b) => b.textContent === 'Giữ bản của tôi')!
    expect(keep).toBeTruthy()
    await act(async () => keep.click())
    expect(api.writeText).toHaveBeenLastCalledWith('a/ghi.txt', 'của tôi', 1, true)
  })
  it('keeps the text beside the file when it closes during such a conflict', async () => {
    api.writeText.mockRejectedValueOnce(new Error('CHANGED_ON_DISK'))
    const ta = await show()
    type(ta, 'của tôi')
    act(() => root!.unmount()); root = null
    await vi.waitFor(() => expect(api.createFile).toHaveBeenCalled())
    expect(api.createFile.mock.calls[0][0]).toMatch(/^a\/ghi \(bản chưa lưu \w+\)\.txt$/)
    await vi.waitFor(() => expect(api.writeText).toHaveBeenLastCalledWith(api.createFile.mock.calls[0][0], 'của tôi'))
  })
  it('reloads a version changed on disk only when nothing is unsaved', async () => {
    const ta = await show()
    api.readText.mockResolvedValue({ text: 'từ máy khác', mtime: 3 })
    await act(async () => ctl!.changed())
    expect(ta.value).toBe('từ máy khác')
    type(ta, 'đang gõ')
    api.readText.mockResolvedValue({ text: 'lần nữa', mtime: 4 })
    await act(async () => ctl!.changed())
    expect(ta.value).toBe('đang gõ')
  })
  it('a reload begun while a save runs does not replace the text', async () => {
    const ta = await show()
    type(ta, 'mới')
    let finish!: (v: number) => void
    api.writeText.mockImplementationOnce(() => new Promise<number>((ok) => { finish = ok }))
    const saving = ctl!.flush()
    api.readText.mockResolvedValue({ text: 'cũ', mtime: 1 }) // read before the save's rename landed
    await act(async () => ctl!.changed())
    expect(api.readText).toHaveBeenCalledTimes(1) // not even started while the save runs
    await act(async () => { finish(5); await saving })
    expect(ta.value).toBe('mới')
    type(ta, 'mới nữa')
    await act(() => ctl!.flush())
    expect(api.writeText).toHaveBeenLastCalledWith('a/ghi.txt', 'mới nữa', 5, false) // the base is the version just saved
  })
  it('a failed save keeps the text, stops the app from leaving, and is tried again', async () => {
    const ta = await show()
    type(ta, 'mới')
    api.writeText.mockRejectedValueOnce(new Error('EBUSY: resource busy'))
    await expect(act(() => ctl!.flush())).rejects.toThrow(/EBUSY/)
    await act(async () => undefined) // let the status line render
    expect(document.body.textContent).toContain('Lỗi lưu')
    await act(() => ctl!.flush())
    expect(api.writeText).toHaveBeenLastCalledWith('a/ghi.txt', 'mới', 1, false)
  })
})
