import type { RichText } from "@tasuki/domain/Tasks"
import { Button } from "@tasuki/ui/components/button"
import { EditorContent, type JSONContent, useEditor } from "@tiptap/react"
import StarterKit from "@tiptap/starter-kit"
import { useEffect, useLayoutEffect, useState } from "react"

const extensions = [StarterKit]
const editorProps = {
  attributes: { class: "tiptap-content min-h-6 outline-none", "aria-label": "Description" }
}

/** Our stored document as editor content (an empty string when there is none). */
const toContent = (doc: RichText | null): JSONContent | string => (doc as JSONContent | null) ?? ""

const isEmpty = (doc: RichText | null) =>
  doc === null ||
  (doc.content ?? []).every(
    (node) =>
      typeof node === "object" &&
      node !== null &&
      "type" in node &&
      node.type === "paragraph" &&
      !("content" in node)
  )

/**
 * A task's description: rich text shown read-only, with Edit to change it.
 * Saving an empty document clears the description.
 */
export function DescriptionEditor({
  value,
  editable,
  saving,
  onSave
}: {
  readonly value: RichText | null
  readonly editable: boolean
  readonly saving: boolean
  readonly onSave: (doc: RichText | null) => Promise<unknown>
}) {
  const [editing, setEditing] = useState(false)
  // useEditor re-applies these options on every render, so `editable` must
  // follow the state; a fixed `false` would switch editing off mid-typing.
  const editor = useEditor({
    extensions,
    content: toContent(value),
    editable: editing,
    immediatelyRender: true,
    editorProps
  })

  // Follow the saved value while not editing (e.g. after someone else's change).
  useEffect(() => {
    if (editor && !editing) editor.commands.setContent(toContent(value), { emitUpdate: false })
  }, [editor, value, editing])

  // Focus the editor in the same commit that shows it. The Edit button
  // disappears in that commit, and Tiptap's own focus command waits a frame,
  // long enough for the panel's focus trap to take focus back.
  useLayoutEffect(() => {
    if (!editor || !editing) return
    editor.setEditable(true)
    editor.view.focus()
    editor.commands.setTextSelection(editor.state.doc.content.size)
  }, [editor, editing])

  const startEditing = () => setEditing(true)
  const stopEditing = () => {
    editor?.setEditable(false)
    setEditing(false)
  }

  const save = async () => {
    if (!editor) return
    const doc = editor.getJSON() as RichText
    await onSave(isEmpty(doc) ? null : doc)
    stopEditing()
  }

  return (
    <section className="flex flex-col gap-2">
      <div className="flex items-center justify-between">
        <h3 className="font-semibold">Description</h3>
        {editable && !editing && (
          <Button
            variant="ghost"
            size="sm"
            className="text-muted-foreground"
            onClick={startEditing}
          >
            Edit
          </Button>
        )}
      </div>
      <div
        className={
          editing
            ? "rounded-lg border border-input px-3 py-2 focus-within:border-ring focus-within:ring-[3px] focus-within:ring-ring/50"
            : ""
        }
      >
        {!editing && isEmpty(value) && <p className="text-muted-foreground">No description yet.</p>}
        {/* Always mounted and focusable (only visually hidden while empty), so Edit can focus it at once. */}
        <EditorContent editor={editor} className={!editing && isEmpty(value) ? "sr-only" : ""} />
      </div>
      {editing && (
        <div className="flex justify-end gap-2">
          <Button
            variant="outline"
            onClick={() => {
              editor?.commands.setContent(toContent(value), { emitUpdate: false })
              stopEditing()
            }}
          >
            Cancel
          </Button>
          <Button disabled={saving} onClick={save}>
            {saving ? "Saving…" : "Save"}
          </Button>
        </div>
      )}
    </section>
  )
}
