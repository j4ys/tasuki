import type { RichText } from "@tasuki/domain/Tasks"
import { EditorContent, useEditor, useEditorState } from "@tiptap/react"
import StarterKit from "@tiptap/starter-kit"
import {
  BoldIcon,
  CodeIcon,
  Heading2Icon,
  ItalicIcon,
  ListIcon,
  ListOrderedIcon,
  QuoteIcon,
  StrikethroughIcon
} from "lucide-react"
import { type ReactNode, useEffect, useRef } from "react"

const extensions = [StarterKit]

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
  /** Called whenever the document changes; `null` when empty. */
  readonly onChange: (doc: RichText | null) => void
  /** Increment to clear the editor (e.g. after "Create another"). */
  readonly resetKey?: number
  /** Triggered by Cmd/Ctrl+Enter inside the editor. */
  readonly onSubmitShortcut?: () => void
  /** Optional ref to focus the editor programmatically. */
  readonly focusRef?: React.MutableRefObject<(() => void) | null>
  readonly placeholder?: string
}

/**
 * Rich-text description editor with formatting toolbar and Markdown shortcuts,
 * used on the New task page.
 */
export function RichTextEditor({
  onChange,
  resetKey = 0,
  onSubmitShortcut,
  focusRef,
  placeholder = "Add a description…"
}: RichTextEditorProps) {
  const submitRef = useRef(onSubmitShortcut)
  submitRef.current = onSubmitShortcut
  const onChangeRef = useRef(onChange)
  onChangeRef.current = onChange

  const editor = useEditor({
    extensions,
    content: "",
    immediatelyRender: true,
    editorProps: {
      attributes: {
        class: "tiptap-content min-h-56 outline-none",
        "aria-label": "Description"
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

      <div className="border-t border-border px-4 py-2 text-xs text-muted-foreground">
        Markdown works too: type <code className="text-foreground/80">##</code> for a heading or{" "}
        <code className="text-foreground/80">-</code> for a list.
      </div>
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
