// @vitest-environment jsdom
import { describe, it, expect, afterEach } from 'vitest'
import { Editor as TipTap } from '@tiptap/core'
import { makeExtensions } from './Editor'
import { moveBlock, addBlockBelow } from './keys'
import { DEFAULT_KEYMAP, sanitizeKeymap, ACTIONS } from '../../main/keymap'

const made: TipTap[] = []
afterEach(() => { while (made.length) made.pop()!.destroy() })
const make = (content: string) => { const e = new TipTap({ extensions: makeExtensions(), content }); made.push(e); return e }
const md = (e: TipTap) => ((e.storage as any).markdown.getMarkdown() as string).replace(/\n+/g, '|')

describe('block keyboard controls', () => {
  it('moves the block with the cursor down and up, keeping the cursor in it', () => {
    const e = make('một\n\nhai\n\nba\n')
    e.commands.setTextSelection(2) // inside "một"
    expect(moveBlock(e, 1)).toBe(true)
    expect(md(e)).toBe('hai|một|ba')
    expect(e.state.selection.$from.parent.textContent).toBe('một')
    expect(moveBlock(e, 1)).toBe(true)
    expect(md(e)).toBe('hai|ba|một')
    expect(moveBlock(e, 1)).toBe(false) // already last
    expect(moveBlock(e, -1)).toBe(true)
    expect(md(e)).toBe('hai|một|ba')
  })
  it('does nothing at the edges', () => {
    const e = make('a\n\nb\n')
    e.commands.setTextSelection(1)
    expect(moveBlock(e, -1)).toBe(false)
  })
  it('adds an empty block with "/" under the current one', () => {
    const e = make('a\n\nb\n')
    e.commands.setTextSelection(1)
    expect(addBlockBelow(e)).toBe(true)
    expect(e.state.doc.child(1).textContent).toBe('/')
    expect(e.state.doc.childCount).toBe(3)
  })
  it('has default keys that are valid and unique', () => {
    expect(sanitizeKeymap(DEFAULT_KEYMAP)).toEqual(DEFAULT_KEYMAP)
    expect(new Set(Object.values(DEFAULT_KEYMAP)).size).toBe(ACTIONS.length)
  })
})
