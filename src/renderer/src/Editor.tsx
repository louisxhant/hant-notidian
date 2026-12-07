import { useEditor, EditorContent } from '@tiptap/react'
import StarterKit from '@tiptap/starter-kit'
import { Markdown } from 'tiptap-markdown'

export function Editor({ initial, onChange }: { initial: string; onChange: (md: string) => void }) {
  const editor = useEditor({
    extensions: [StarterKit, Markdown],
    content: initial,
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    onUpdate: ({ editor }) => onChange((editor.storage as any).markdown.getMarkdown())
  })
  return <EditorContent editor={editor} />
}
