import { Extension } from '@tiptap/core'
import { Plugin } from '@tiptap/pm/state'
import { eventToKey, conflictOf, DEFAULT_KEYMAP, type Action, type Keymap } from '../../main/keymap'

const EDITOR_ACTIONS: Exclude<Action, 'search'>[] = ['bold', 'italic', 'underline', 'strike', 'code']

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
