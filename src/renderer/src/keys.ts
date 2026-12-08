import { Extension } from '@tiptap/core'
import { Plugin, TextSelection } from '@tiptap/pm/state'
import type { Editor } from '@tiptap/core'
import { eventToKey, conflictOf, DEFAULT_KEYMAP, type Action, type Keymap } from '../../main/keymap'

const EDITOR_ACTIONS: Exclude<Action, 'search'>[] = ['bold', 'italic', 'underline', 'strike', 'code', 'blockUp', 'blockDown', 'blockAdd']

/** Swap the top-level block holding the cursor with its neighbour; the cursor stays at the same place inside it. */
export function moveBlock(e: Editor, dir: -1 | 1): boolean {
  const { state } = e
  const { $from, head } = state.selection
  if ($from.depth < 1) return false
  const start = $from.before(1)
  const node = state.doc.nodeAt(start)
  if (!node) return false
  const end = start + node.nodeSize
  let newStart: number
  const tr = state.tr
  if (dir < 0) {
    const prev = state.doc.resolve(start).nodeBefore
    if (!prev) return false
    newStart = start - prev.nodeSize
    tr.delete(start, end).insert(newStart, node)
  } else {
    const next = state.doc.nodeAt(end)
    if (!next) return false
    newStart = start + next.nodeSize
    tr.delete(start, end).insert(newStart, node)
  }
  try { tr.setSelection(TextSelection.create(tr.doc, newStart + (head - start))) } catch { /* keep the mapped selection */ }
  e.view.dispatch(tr.scrollIntoView())
  return true
}

/** An empty paragraph under the current block with "/" typed, so the insert menu opens (same as the + handle). */
export function addBlockBelow(e: Editor): boolean {
  const { $from } = e.state.selection
  if ($from.depth < 1) return false
  const pos = $from.after(1)
  return e.chain().focus().insertContentAt(pos, { type: 'paragraph', content: [{ type: 'text', text: '/' }] }).run()
}

/**
 * Formatting shortcuts from the user's keymap. Runs before TipTap's own bindings: a key that is
 * bound to an action runs it; a built-in key that was moved away does nothing any more.
 */
export const Keys = (getMap: () => Keymap) =>
  Extension.create({
    name: 'userKeys',
    priority: 1000,
    addProseMirrorPlugins() {
      const editor = this.editor
      const run = (a: Exclude<Action, 'search'>) => {
        if (a === 'blockUp') { moveBlock(editor, -1); return }
        if (a === 'blockDown') { moveBlock(editor, 1); return }
        if (a === 'blockAdd') { addBlockBelow(editor); return }
        const c = editor.chain().focus()
        ;({ bold: () => c.toggleBold(), italic: () => c.toggleItalic(), underline: () => c.toggleUnderline(), strike: () => c.toggleStrike(), code: () => c.toggleCode() })[a]().run()
      }
      return [
        new Plugin({
          props: {
            handleKeyDown(_view, ev) {
              const key = eventToKey(ev)
              if (!key) return false
              const map = getMap()
              const hit = EDITOR_ACTIONS.find((a) => map[a] === key)
              if (hit) { ev.preventDefault(); run(hit); return true }
              // a default key that now belongs to nothing (it was moved): swallow it
              const wasDefault = EDITOR_ACTIONS.some((a) => DEFAULT_KEYMAP[a] === key)
              return wasDefault && !conflictOf(map, 'search', key)
            }
          }
        })
      ]
    }
  })
