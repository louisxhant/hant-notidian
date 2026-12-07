import { Extension } from '@tiptap/core'
import { Plugin, PluginKey } from '@tiptap/pm/state'
import { Decoration, DecorationSet } from '@tiptap/pm/view'
import type { Node as PMNode } from '@tiptap/pm/model'
import type { Thread } from '../../main/comments'

export interface Anchor { id: string; from: number; to: number }

/**
 * Where each open thread's quoted text sits in the page. Comments live outside the .md file, so the
 * place is found again from the quoted text: the first occurrence inside a single block. A thread
 * whose text was edited away has no anchor and simply stays a comment on the page.
 */
export function findAnchors(doc: PMNode, threads: Pick<Thread, 'id' | 'anchor' | 'resolved'>[]): Anchor[] {
  const out: Anchor[] = []
  const wanted = threads.filter((t) => !t.resolved && t.anchor.trim())
  if (!wanted.length) return out
  doc.descendants((node, pos) => {
    if (!node.isTextblock) return
    // keep a 1:1 map between characters and document positions (atoms count as one placeholder)
    const text = node.textBetween(0, node.content.size, undefined, '\uFFFC')
    for (const t of wanted) {
      if (out.some((a) => a.id === t.id)) continue
      const i = text.indexOf(t.anchor.trim())
      if (i >= 0) out.push({ id: t.id, from: pos + 1 + i, to: pos + 1 + i + t.anchor.trim().length })
    }
  })
  return out
}

export const commentsKey = new PluginKey<Thread[]>('comments')

/** Highlights anchored comments in the page; `onOpen(id)` runs when one is clicked. */
export const CommentMarks = (onOpen: (id: string) => void) =>
  Extension.create({
    name: 'commentMarks',
    addProseMirrorPlugins: () => [
      new Plugin<Thread[]>({
        key: commentsKey,
        state: { init: () => [], apply: (tr, v) => (tr.getMeta(commentsKey) as Thread[] | undefined) ?? v },
        props: {
          decorations(state) {
            const marks = findAnchors(state.doc, commentsKey.getState(state) ?? [])
            return DecorationSet.create(state.doc, marks.map((a) => Decoration.inline(a.from, a.to, { class: 'comment', 'data-thread': a.id })))
          },
          handleClick(_view, _pos, ev) {
            const el = (ev.target as HTMLElement).closest?.('[data-thread]')
            const id = el?.getAttribute('data-thread')
            if (!id || ev.ctrlKey || ev.metaKey) return false
            onOpen(id)
            return false // the click still places the caret
          }
        }
      })
    ]
  })
