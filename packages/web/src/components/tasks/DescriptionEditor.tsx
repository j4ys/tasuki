import type { RichText } from "@tasuki/domain/Tasks"
import { Button } from "@tasuki/ui/components/button"
import { EditorContent, type JSONContent, useEditor } from "@tiptap/react"
import StarterKit from "@tiptap/starter-kit"
import { useEffect, useRef, useState } from "react"
import { AttachmentImageNode } from "./attachmentImageExtension.tsx"
import { isRichTextEmpty, type PastedImageResult, RichTextEditor } from "./RichTextEditor.tsx"

const extensions = [StarterKit, AttachmentImageNode]
const readOnlyProps = {
  attributes: { class: "tiptap-content outline-none", "aria-label": "Description" }
}

const toContent = (doc: RichText | null): JSONContent | string => (doc as JSONContent | null) ?? ""

/**
 * A task's description: rich text shown read-only, with Edit opening the full
 * formatting toolbar editor (matching the New task composer). Saving an empty
 * document clears the description.
 */
export function DescriptionEditor({
  value,
  editable,
  saving,
  onSave,
  onPasteImage
}: {
  readonly value: RichText | null
  readonly editable: boolean
  readonly saving: boolean
  readonly onSave: (doc: RichText | null) => Promise<unknown>
  readonly onPasteImage?: ((file: File) => Promise<PastedImageResult>) | undefined
}) {
  const [editing, setEditing] = useState(false)
  const draftRef = useRef<RichText | null>(value)
  const savingRef = useRef(false)

  const readOnlyEditor = useEditor({
    extensions,
    content: toContent(value),
    editable: false,
    immediatelyRender: true,
    editorProps: readOnlyProps
  })

  useEffect(() => {
    if (readOnlyEditor && !editing) {
      readOnlyEditor.commands.setContent(toContent(value), { emitUpdate: false })
    }
  }, [readOnlyEditor, value, editing])

  const startEditing = () => {
    draftRef.current = value
    setEditing(true)
  }

  const cancel = () => {
    draftRef.current = value
    setEditing(false)
  }

  const save = async () => {
    if (saving || savingRef.current) return
    savingRef.current = true
    try {
      const next = draftRef.current
      await onSave(isRichTextEmpty(next) ? null : next)
      setEditing(false)
    } finally {
      savingRef.current = false
    }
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

      {editing ? (
        <>
          <RichTextEditor
            initialValue={value}
            autoFocusOnMount
            minHeightClass="min-h-32"
            onChange={(doc) => {
              draftRef.current = doc
            }}
            onSubmitShortcut={() => void save()}
            onPasteImage={onPasteImage}
          />
          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" onClick={cancel}>
              Cancel
            </Button>
            <Button type="button" loading={saving} onClick={() => void save()}>
              {saving ? "Saving…" : "Save"}
            </Button>
          </div>
        </>
      ) : isRichTextEmpty(value) ? (
        <p className="text-muted-foreground">No description yet.</p>
      ) : (
        <EditorContent editor={readOnlyEditor} />
      )}
    </section>
  )
}
