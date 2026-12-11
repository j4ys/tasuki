import { MaxAttachmentSizeBytes } from "@tasuki/domain/Attachments"
import type { AttachmentId } from "@tasuki/domain/Ids"
import type { RichText } from "@tasuki/domain/Tasks"
import { FieldError } from "@tasuki/ui/components/field"
import { EditorContent, type JSONContent, useEditor, useEditorState } from "@tiptap/react"
import StarterKit from "@tiptap/starter-kit"
import {
  BoldIcon,
  CodeIcon,
  Heading2Icon,
  ImagePlusIcon,
  ItalicIcon,
  ListIcon,
  ListOrderedIcon,
  Loader2Icon,
  QuoteIcon,
  StrikethroughIcon
} from "lucide-react"
import { type ReactNode, useEffect, useLayoutEffect, useRef, useState } from "react"
import { errorMessage } from "../../lib/errors.ts"
import { AttachmentImageNode, extractPastedImages } from "./attachmentImageExtension.tsx"

const extensions = [StarterKit, AttachmentImageNode]

export interface PastedImageResult {
  readonly attachmentId?: AttachmentId
  readonly pendingId?: string
  readonly previewUrl?: string
  readonly alt: string
}

/** True when a Tiptap document contains no text or rich blocks. */
export const isRichTextEmpty = (doc: RichText | null | undefined): boolean =>
  doc === null ||
  doc === undefined ||
  (doc.content ?? []).every(
    (node) =>
      typeof node === "object" &&
      node !== null &&
      "type" in node &&
      node.type === "paragraph" &&
      !("content" in node)
  )

export interface RichTextEditorProps {
  /** Initial document content when mounting (e.g. editing an existing description). */
  readonly initialValue?: RichText | null
  /** Called whenever the document changes; `null` when empty. */
  readonly onChange: (doc: RichText | null) => void
  /** Increment to clear the editor (e.g. after "Create another"). */
  readonly resetKey?: number
  /** Triggered by Cmd/Ctrl+Enter inside the editor. */
  readonly onSubmitShortcut?: () => void
  /** Uploads or stages a pasted/selected image and returns attrs for the inline image node. */
  readonly onPasteImage?: ((file: File) => Promise<PastedImageResult>) | undefined
  /** Optional ref to focus the editor programmatically. */
  readonly focusRef?: React.MutableRefObject<(() => void) | null>
  /** Focus synchronously on mount (prevents Sheet focus-trap from stealing focus). */
  readonly autoFocusOnMount?: boolean
  readonly minHeightClass?: string
  readonly placeholder?: string
}

/**
 * Rich-text description editor with formatting toolbar and Markdown shortcuts,
 * shared by the New task page and the Task details panel.
 */
export function RichTextEditor({
  initialValue = null,
  onChange,
  resetKey = 0,
  onSubmitShortcut,
  onPasteImage,
  focusRef,
  autoFocusOnMount = false,
  minHeightClass = "min-h-56",
  placeholder = "Add a description…"
}: RichTextEditorProps) {
  const submitRef = useRef(onSubmitShortcut)
  submitRef.current = onSubmitShortcut
  const onChangeRef = useRef(onChange)
  onChangeRef.current = onChange
  const pasteImageRef = useRef(onPasteImage)
  pasteImageRef.current = onPasteImage
  const imageInputRef = useRef<HTMLInputElement>(null)
  const [uploadingCount, setUploadingCount] = useState(0)
  const [pasteError, setPasteError] = useState<string | null>(null)
  const handleImagesRef = useRef<(files: ReadonlyArray<File>) => Promise<void>>(async () => {})

  const editor = useEditor({
    extensions,
    content: (initialValue as JSONContent | null) ?? "",
    immediatelyRender: true,
    editorProps: {
      attributes: {
        class: `tiptap-content ${minHeightClass} outline-none`,
        "aria-label": "Description"
      },
      handlePaste: (_view, event) => {
        if (!pasteImageRef.current) return false
        const images = extractPastedImages(event.clipboardData)
        if (images.length === 0) return false
        event.preventDefault()
        void handleImagesRef.current(images)
        return true
      },
      handleKeyDown: (_view, event) => {
        if ((event.metaKey || event.ctrlKey) && event.key === "Enter") {
          event.preventDefault()
          event.stopPropagation()
          submitRef.current?.()
          return true
        }
        return false
      }
    },
    onUpdate: ({ editor: current }) => {
      const doc = current.getJSON() as RichText
      onChangeRef.current(isRichTextEmpty(doc) ? null : doc)
    }
  })

  handleImagesRef.current = async (files: ReadonlyArray<File>) => {
    const handler = pasteImageRef.current
    if (!handler || !editor || files.length === 0) return
    setPasteError(null)
    setUploadingCount((c) => c + files.length)
    try {
      for (const file of files) {
        if (file.size === 0) throw new Error(`"${file.name}" is empty.`)
        if (file.size > MaxAttachmentSizeBytes) {
          throw new Error(`"${file.name}" is larger than 25 MB.`)
        }
        const inserted = await handler(file)
        editor
          .chain()
          .focus()
          .insertContent({
            type: "attachmentImage",
            attrs: {
              attachmentId: inserted.attachmentId ?? null,
              pendingId: inserted.pendingId ?? null,
              previewUrl: inserted.previewUrl ?? null,
              alt: inserted.alt
            }
          })
          .run()
      }
    } catch (err) {
      setPasteError(errorMessage(err))
    } finally {
      setUploadingCount((c) => Math.max(0, c - files.length))
      if (imageInputRef.current) imageInputRef.current.value = ""
    }
  }

  useLayoutEffect(() => {
    if (!editor || !autoFocusOnMount) return
    editor.view.focus()
    editor.commands.setTextSelection(editor.state.doc.content.size)
  }, [editor, autoFocusOnMount])

  useEffect(() => {
    if (!focusRef) return
    focusRef.current = () => {
      editor?.commands.focus("end")
    }
    return () => {
      focusRef.current = null
    }
  }, [editor, focusRef])

  const lastReset = useRef(resetKey)
  useEffect(() => {
    if (!editor || lastReset.current === resetKey) return
    lastReset.current = resetKey
    editor.commands.clearContent(false)
    onChangeRef.current(null)
  }, [editor, resetKey])

  const state = useEditorState({
    editor,
    selector: (ctx) => ({
      empty: ctx.editor ? isRichTextEmpty(ctx.editor.getJSON() as RichText) : true,
      heading: ctx.editor?.isActive("heading", { level: 2 }) ?? false,
      bold: ctx.editor?.isActive("bold") ?? false,
      italic: ctx.editor?.isActive("italic") ?? false,
      strike: ctx.editor?.isActive("strike") ?? false,
      bulletList: ctx.editor?.isActive("bulletList") ?? false,
      orderedList: ctx.editor?.isActive("orderedList") ?? false,
      blockquote: ctx.editor?.isActive("blockquote") ?? false,
      code: (ctx.editor?.isActive("code") || ctx.editor?.isActive("codeBlock")) ?? false
    })
  })

  const run = (command: () => void) => () => {
    if (!editor) return
    command()
  }

  return (
    <div className="flex flex-col overflow-hidden rounded-lg border border-border bg-card/60 transition-[border-color,box-shadow] focus-within:border-input focus-within:ring-1 focus-within:ring-input">
      <div
        role="toolbar"
        aria-label="Formatting"
        className="flex flex-wrap items-center gap-0.5 border-b border-border px-2.5 py-1.5"
      >
        <ToolbarButton
          label="Heading"
          active={state?.heading ?? false}
          onClick={run(() => editor?.chain().focus().toggleHeading({ level: 2 }).run())}
        >
          <Heading2Icon />
        </ToolbarButton>
        <ToolbarButton
          label="Bold"
          active={state?.bold ?? false}
          onClick={run(() => editor?.chain().focus().toggleBold().run())}
        >
          <BoldIcon />
        </ToolbarButton>
        <ToolbarButton
          label="Italic"
          active={state?.italic ?? false}
          onClick={run(() => editor?.chain().focus().toggleItalic().run())}
        >
          <ItalicIcon />
        </ToolbarButton>
        <ToolbarButton
          label="Strikethrough"
          active={state?.strike ?? false}
          onClick={run(() => editor?.chain().focus().toggleStrike().run())}
        >
          <StrikethroughIcon />
        </ToolbarButton>
        <span aria-hidden="true" className="mx-1.5 h-4 w-px bg-border" />
        <ToolbarButton
          label="Bullet list"
          active={state?.bulletList ?? false}
          onClick={run(() => editor?.chain().focus().toggleBulletList().run())}
        >
          <ListIcon />
        </ToolbarButton>
        <ToolbarButton
          label="Numbered list"
          active={state?.orderedList ?? false}
          onClick={run(() => editor?.chain().focus().toggleOrderedList().run())}
        >
          <ListOrderedIcon />
        </ToolbarButton>
        <ToolbarButton
          label="Blockquote"
          active={state?.blockquote ?? false}
          onClick={run(() => editor?.chain().focus().toggleBlockquote().run())}
        >
          <QuoteIcon />
        </ToolbarButton>
        <ToolbarButton
          label="Code"
          active={state?.code ?? false}
          onClick={run(() => editor?.chain().focus().toggleCode().run())}
        >
          <CodeIcon />
        </ToolbarButton>
        {onPasteImage && (
          <>
            <span aria-hidden="true" className="mx-1.5 h-4 w-px bg-border" />
            <input
              ref={imageInputRef}
              type="file"
              accept="image/*"
              multiple
              className="sr-only"
              aria-label="Insert image"
              onChange={(e) => void handleImagesRef.current(Array.from(e.target.files ?? []))}
            />
            <ToolbarButton
              label="Insert image"
              active={false}
              onClick={() => imageInputRef.current?.click()}
            >
              <ImagePlusIcon />
            </ToolbarButton>
          </>
        )}
      </div>

      {/* biome-ignore lint/a11y/noStaticElementInteractions: clicking empty space below text focuses the editor */}
      {/* biome-ignore lint/a11y/useKeyWithClickEvents: keyboard focus enters the editor directly */}
      <div
        className="relative flex-1 cursor-text px-4 py-3.5"
        onClick={(event) => {
          if (event.target === event.currentTarget) editor?.commands.focus("end")
        }}
      >
        {(state?.empty ?? true) && (
          <p
            aria-hidden="true"
            className="pointer-events-none absolute top-3.5 left-4 text-muted-foreground/60 select-none"
          >
            {placeholder}
          </p>
        )}
        <EditorContent editor={editor} />
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border px-4 py-2 text-xs text-muted-foreground">
        <span>
          Markdown works too: type <code className="text-foreground/80">##</code> for a heading or{" "}
          <code className="text-foreground/80">-</code> for a list.
          {onPasteImage ? " Paste images to attach them." : ""}
        </span>
        {uploadingCount > 0 && (
          <span className="inline-flex items-center gap-1.5 text-foreground">
            <Loader2Icon className="size-3 animate-spin text-primary" />
            Uploading image…
          </span>
        )}
      </div>
      {pasteError && <FieldError className="px-4 pb-2">{pasteError}</FieldError>}
    </div>
  )
}

function ToolbarButton({
  label,
  active,
  onClick,
  children
}: {
  readonly label: string
  readonly active: boolean
  readonly onClick: () => void
  readonly children: ReactNode
}) {
  return (
    <button
      type="button"
      aria-label={label}
      aria-pressed={active}
      title={label}
      onMouseDown={(e) => {
        // Keep the editor selection intact while clicking toolbar buttons.
        e.preventDefault()
      }}
      onClick={onClick}
      className={`flex size-7 items-center justify-center rounded-md transition-colors [&_svg]:size-3.75 ${
        active
          ? "bg-secondary text-foreground"
          : "text-muted-foreground hover:bg-accent hover:text-foreground"
      }`}
    >
      {children}
    </button>
  )
}
