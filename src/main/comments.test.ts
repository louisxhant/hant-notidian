import { describe, it, expect, beforeEach } from 'vitest'
import { mkdtempSync, readdirSync, readFileSync, renameSync, mkdirSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { writePage } from './workspace'
import { listThreads, addThread, reply, setResolved, parseMentions, knownPeople, handle } from './comments'

let root: string
beforeEach(async () => {
  root = mkdtempSync(join(tmpdir(), 'cm-'))
  await writePage(root, 'Dự án/Trang.md', {}, 'nội dung')
})

describe('comments', () => {
  it('is empty for a page with no comments', async () => {
    expect(await listThreads(root, 'Dự án/Trang.md')).toEqual([])
  })
  it('stores threads in .workspace/comments, not in the page', async () => {
    await addThread(root, 'Dự án/Trang.md', 'luồng dữ liệu', 'Thêm sơ đồ?', 'An')
    const files = readdirSync(join(root, '.workspace', 'comments'))
    expect(files).toHaveLength(1)
    const page = readFileSync(join(root, 'Dự án', 'Trang.md'), 'utf8')
    expect(page).toContain('nội dung')
    expect(page).not.toContain('luồng dữ liệu') // only an id is added to the page, never the comment
    expect(files[0]).toBe(`${/id: (\S+)/.exec(page)![1]}.json`)
  })
  it('follows the page when it is renamed or moved', async () => {
    await addThread(root, 'Dự án/Trang.md', '', 'Giữ lại?', 'An')
    renameSync(join(root, 'Dự án', 'Trang.md'), join(root, 'Tên mới.md'))
    expect((await listThreads(root, 'Tên mới.md')).map((t) => t.messages[0].text)).toEqual(['Giữ lại?'])
  })
  it('reads the old path-named file and moves it to the id file on the next save', async () => {
    mkdirSync(join(root, '.workspace', 'comments'), { recursive: true })
    const old = [{ id: 't-old', anchor: '', resolved: false, messages: [{ who: 'An', when: '2026-01-01T00:00:00Z', text: 'cũ' }] }]
    writeFileSync(join(root, '.workspace', 'comments', 'Dự án__Trang.json'), JSON.stringify(old))
    expect((await listThreads(root, 'Dự án/Trang.md'))[0].messages[0].text).toBe('cũ')
    await addThread(root, 'Dự án/Trang.md', '', 'mới', 'Bình')
    const files = readdirSync(join(root, '.workspace', 'comments'))
    expect(files).toHaveLength(1)
    expect(files[0]).not.toBe('Dự án__Trang.json')
    expect((await listThreads(root, 'Dự án/Trang.md')).map((t) => t.messages[0].text)).toEqual(['cũ', 'mới'])
  })
  it('a normal save of the page keeps its id', async () => {
    await addThread(root, 'Dự án/Trang.md', '', 'x', 'An')
    await writePage(root, 'Dự án/Trang.md', {}, 'sửa nội dung')
    expect(await listThreads(root, 'Dự án/Trang.md')).toHaveLength(1)
  })
  it('replies and resolves', async () => {
    const [t] = await addThread(root, 'Dự án/Trang.md', '', 'Đổi tiêu đề?', 'Bình')
    await reply(root, 'Dự án/Trang.md', t.id, 'Ok', 'Hà')
    let threads = await setResolved(root, 'Dự án/Trang.md', t.id, true)
    expect(threads[0].resolved).toBe(true)
    expect(threads[0].messages.map((m) => m.who)).toEqual(['Bình', 'Hà'])
    threads = await setResolved(root, 'Dự án/Trang.md', t.id, false)
    expect(threads[0].resolved).toBe(false)
  })
  it('rejects empty text and unknown threads', async () => {
    await expect(addThread(root, 'Dự án/Trang.md', '', '   ', 'An')).rejects.toThrow()
    await expect(reply(root, 'Dự án/Trang.md', 'nope', 'x', 'An')).rejects.toThrow()
    await expect(setResolved(root, 'Dự án/Trang.md', 'nope', true)).rejects.toThrow()
  })
  it('rejects page paths outside the workspace', async () => {
    await expect(listThreads(root, '../x.md')).rejects.toThrow()
  })
})

describe('mentions', () => {
  it('finds @names, including Vietnamese ones, once each', () => {
    expect(parseMentions('Nhờ @Hà xem, @Bình-An và @Hà nữa. mail a@b.com không tính')).toEqual(['Hà', 'Bình-An'])
    expect(parseMentions('hết câu @An.')).toEqual(['An'])
    expect(parseMentions('không có ai')).toEqual([])
  })
  it('writes names with spaces so that a mention finds them again', () => {
    expect(parseMentions(`nhờ @${handle('Jane Doe')} xem`)).toEqual([handle('Jane Doe')])
  })
  it('stores mentions with the message and suggests known people', async () => {
    const [t] = await addThread(root, 'Dự án/Trang.md', 'đoạn', 'Nhờ @Hà xem', 'An')
    const threads = await reply(root, 'Dự án/Trang.md', t.id, '@An ok, cc @Cường', 'Hà')
    expect(threads[0].messages.map((m) => m.mentions)).toEqual([['Hà'], ['An', 'Cường']])
    expect(knownPeople(threads)).toEqual(['An', 'Cường', 'Hà'])
  })
})
