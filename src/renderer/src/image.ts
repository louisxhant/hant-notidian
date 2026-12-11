import { mergeAttributes } from '@tiptap/core'
import Image from '@tiptap/extension-image'
import type { Node as PMNode } from '@tiptap/pm/model'
import { tr } from './i18n'

/** Narrowest width an image can be dragged to, in pixels. */
export const MIN_IMAGE_WIDTH = 32

/**
 * `|300` (or `|300x200`) written right after the alt text, with no space before the bar, as Obsidian writes it.
 * Alt text that ends in a space then `|2024` ("Doanh thu |2024") is just text.
 */
const WIDTH_SUFFIX = /^(|.*\S)\|(\d{1,5})(?:x\d{1,5})?$/

/**
 * Alt text and display width of an image written Obsidian style: `![alt|300](src)` is 300px wide
 * (`|300x200` also reads as 300px wide; the height follows the image's own proportions).
 */
export function splitAlt(raw: string | null | undefined): { alt: string; width: number | null } {
  const s = String(raw ?? '')
  const m = WIDTH_SUFFIX.exec(s)
  if (!m) return { alt: s, width: null }
  const w = Number(m[2])
  return w > 0 ? { alt: m[1], width: w } : { alt: s, width: null }
}

/**
 * Alt text and width as written in Markdown. Alt text that would itself read as a width (`a|5` with no width set)
 * gets a space before its last bar, so it reads back as text, not as a 5px wide image.
 */
export function joinAlt(alt: string, width: number | null): string {
  if (width && width > 0) return `${alt.trimEnd()}|${Math.round(width)}`
  return WIDTH_SUFFIX.test(alt) ? alt.replace(/\|(?=[^|]*$)/, ' |') : alt
}

/** Width kept on the HTML this editor writes (copy and paste between pages); other pages' `width` is not taken. */
const pxWidth = (v: string | null): number | null => (v && /^\d{1,5}$/.test(v) ? Number(v) || null : null)

/**
 * Images this editor writes as HTML always carry `data-width` (0: no width): their alt is the alt as it is.
 * Images from Markdown or other pages have none, and `|300` at the end of their alt is the width.
 */
const ours = (el: HTMLElement) => el.hasAttribute('data-width')

/**
 * Block-level image with its own serializer: tiptap-markdown's inline-image output can merge the surrounding
 * paragraph into the previous heading, so images are written as their own block followed by a blank line.
 * `src` stays relative in the document and the .md file; only the DOM gets the loadable URL from `url`.
 * In the editor an image has a handle on its right edge: drag it to change the width (kept in the file as
 * `![alt|300](src)`), double-click it to go back to the image's own size.
 */
export function makeImage(url: (src: string) => string) {
  return Image.extend({
    addAttributes() {
      return {
        ...this.parent?.(),
        alt: {
          default: null,
          parseHTML: (el: HTMLElement) => (!el.hasAttribute('alt') ? null : ours(el) ? el.getAttribute('alt') : splitAlt(el.getAttribute('alt')).alt)
        },
        width: {
          default: null,
          parseHTML: (el: HTMLElement) => (ours(el) ? pxWidth(el.getAttribute('data-width')) : splitAlt(el.getAttribute('alt')).width),
          renderHTML: (attrs: { width?: number | null }) => (attrs.width ? { width: String(attrs.width), 'data-width': String(attrs.width) } : { 'data-width': '0' })
        },
        // the height follows the width; a height pasted with an image would stretch it
        height: { default: null, parseHTML: () => null, renderHTML: () => ({}) }
      }
    },
    renderHTML({ HTMLAttributes }) {
      return ['img', mergeAttributes(HTMLAttributes, { src: url(String(HTMLAttributes.src ?? '')) })]
    },
    addStorage() {
      return {
        markdown: {
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          serialize(state: any, node: PMNode) {
            const alt = joinAlt(String(node.attrs.alt ?? ''), Number(node.attrs.width) || null).replace(/[[\]]/g, '\\$&')
            const src = String(node.attrs.src ?? '').replace(/[()]/g, '\\$&')
            state.write(`![${alt}](${src})`)
            state.closeBlock(node)
          },
          parse: {}
        }
      }
    },
    addNodeView() {
      return ({ node, getPos, editor }) => {
        let cur = node
        const box = document.createElement('div')
        box.className = 'imgbox'
        const frame = document.createElement('span')
        frame.className = 'imgframe'
        const img = document.createElement('img')
        img.draggable = false
        const handle = document.createElement('span')
        handle.className = 'imghandle'
        handle.contentEditable = 'false'
        handle.title = tr('Kéo để đổi độ rộng, bấm đúp để về mặc định')
        frame.append(img, handle)
        box.append(frame)

        const show = (n: PMNode) => {
          const src = url(String(n.attrs.src ?? ''))
          if (img.getAttribute('src') !== src) img.setAttribute('src', src)
          for (const k of ['alt', 'title'] as const) {
            if (n.attrs[k]) img.setAttribute(k, String(n.attrs[k]))
            else img.removeAttribute(k)
          }
          img.style.width = n.attrs.width ? `${n.attrs.width}px` : ''
        }
        show(cur)

        const commit = (width: number | null) => {
          const pos = getPos()
          if (typeof pos !== 'number' || cur.attrs.width === width) return
          editor.view.dispatch(editor.state.tr.setNodeMarkup(pos, undefined, { ...cur.attrs, width }))
        }

        handle.addEventListener('pointerdown', (ev) => {
          if (!editor.isEditable || ev.button !== 0) return
          ev.preventDefault()
          ev.stopPropagation()
          const startX = ev.clientX
          const startW = img.getBoundingClientRect().width
          // as wide as the column the image is in (page, list, quote), never wider; in a table the cell grows
          // with the image, so the table's scrolling frame is the limit
          const room = (box.closest('.tableWrapper') as HTMLElement | null) ?? box
          const maxW = Math.max(MIN_IMAGE_WIDTH, startW, room.clientWidth || box.clientWidth)
          let w = startW
          box.classList.add('resizing')
          handle.setPointerCapture(ev.pointerId)
          const move = (m: PointerEvent) => {
            w = Math.min(maxW, Math.max(MIN_IMAGE_WIDTH, startW + m.clientX - startX))
            img.style.width = `${w}px`
          }
          const up = () => {
            handle.removeEventListener('pointermove', move)
            handle.removeEventListener('pointerup', up)
            handle.removeEventListener('pointercancel', up)
            handle.removeEventListener('lostpointercapture', up)
            box.classList.remove('resizing')
            if (Math.abs(w - startW) < 1) { show(cur); return }
            commit(Math.round(w))
          }
          handle.addEventListener('pointermove', move)
          handle.addEventListener('pointerup', up)
          handle.addEventListener('pointercancel', up)
          handle.addEventListener('lostpointercapture', up)
        })
        handle.addEventListener('dblclick', (ev) => {
          ev.preventDefault()
          ev.stopPropagation()
          if (editor.isEditable) commit(null)
        })
        handle.addEventListener('dragstart', (ev) => ev.preventDefault())

        return {
          dom: box,
          update: (n: PMNode) => {
            if (n.type !== cur.type) return false
            cur = n
            show(n)
            return true
          },
          // events on the handle belong to the handle: no selection, no node drag
          stopEvent: (ev: Event) => ev.target === handle,
          ignoreMutation: () => true
        }
      }
    }
  })
}
