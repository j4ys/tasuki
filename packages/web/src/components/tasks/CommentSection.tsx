import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { MaxAttachmentSizeBytes } from "@tasuki/domain/Attachments"
import type { User } from "@tasuki/domain/Auth"
import type { Board } from "@tasuki/domain/Boards"
import type { Comment } from "@tasuki/domain/Comments"
import type { CommentId, TaskId } from "@tasuki/domain/Ids"
import type { RichText } from "@tasuki/domain/Tasks"
import { Button } from "@tasuki/ui/components/button"
import { FieldError } from "@tasuki/ui/components/field"
import { EditorContent, type JSONContent, useEditor, useEditorState } from "@tiptap/react"
import StarterKit from "@tiptap/starter-kit"
import { AtSignIcon, ImagePlusIcon, Loader2Icon, PencilIcon, Trash2Icon } from "lucide-react"
import { useEffect, useMemo, useRef, useState } from "react"
import { callApi } from "../../lib/api.ts"
import {
  attachmentsQuery,
  commentsQuery,
  relativeTime,
  uploadTaskAttachment
} from "../../lib/collaboration.ts"
import { errorMessage } from "../../lib/errors.ts"
import { taskQuery } from "../../lib/tasks.ts"
import { UserAvatar } from "../UserAvatar.tsx"
import { AttachmentImageNode, extractPastedImages } from "./attachmentImageExtension.tsx"
import {
  detectMentionQuery,
  insertMention,
  isCommentDocEmpty,
  type MentionMatch,
  MentionNode
} from "./mentionExtension.ts"
import type { PastedImageResult } from "./RichTextEditor.tsx"

const extensions = [StarterKit, MentionNode, AttachmentImageNode]

export function CommentSection({
  board,
  taskId,
  taskNumber,
  people
}: {
  readonly board: Board
  readonly taskId: TaskId
  readonly taskNumber: number
  readonly people: ReadonlyArray<User>
}) {
  const queryClient = useQueryClient()
  const comments = useQuery(commentsQuery(taskId))
  const canComment = board.permissions.includes("comment:create")
  const canUpload = board.permissions.includes("attachment:upload")
  const [editingId, setEditingId] = useState<CommentId | null>(null)
  const [deletingId, setDeletingId] = useState<CommentId | null>(null)

  const handlePasteImage = canUpload
    ? async (file: File): Promise<PastedImageResult> => {
        const uploaded = await uploadTaskAttachment(taskId, file)
        await queryClient.invalidateQueries({ queryKey: attachmentsQuery(taskId).queryKey })
        return { attachmentId: uploaded.id, alt: uploaded.filename }
      }
    : undefined

  const refresh = async () => {
    await queryClient.invalidateQueries({ queryKey: commentsQuery(taskId).queryKey })
    await queryClient.invalidateQueries({ queryKey: taskQuery(board.id, taskNumber).queryKey })
  }

  const create = useMutation({
    mutationFn: (body: RichText) =>
      callApi((client) => client.comments.create({ params: { taskId }, payload: { body } })),
    onSuccess: refresh
  })

  const update = useMutation({
    mutationFn: (input: { readonly commentId: CommentId; readonly body: RichText }) =>
      callApi((client) =>
        client.comments.update({
          params: { commentId: input.commentId },
          payload: { body: input.body }
        })
      ),
    onSuccess: async () => {
      setEditingId(null)
      await refresh()
    }
  })

  const remove = useMutation({
    mutationFn: (commentId: CommentId) =>
      callApi((client) => client.comments.delete({ params: { commentId } })),
    onMutate: (commentId) => setDeletingId(commentId),
    onSettled: () => setDeletingId(null),
    onSuccess: refresh
  })

  const mutationError = create.error ?? update.error ?? remove.error

  return (
    <section className="flex flex-col gap-3">
      <div className="flex items-center gap-2">
        <h3 className="font-semibold">Comments</h3>
        {comments.data && comments.data.length > 0 && (
          <span className="text-xs text-muted-foreground tabular-nums">{comments.data.length}</span>
        )}
      </div>

      {comments.isPending && <p className="text-muted-foreground">Loading comments…</p>}
      {comments.isError && <FieldError>{errorMessage(comments.error)}</FieldError>}
      {comments.data && comments.data.length === 0 && !canComment && (
        <p className="text-muted-foreground">No comments yet.</p>
      )}

      {comments.data && comments.data.length > 0 && (
        <div className="flex flex-col gap-3">
          {comments.data.map((comment) => (
            <CommentRow
              key={comment.id}
              comment={comment}
              people={people}
              editing={editingId === comment.id}
              saving={update.isPending && editingId === comment.id}
              deleting={remove.isPending && deletingId === comment.id}
              onStartEdit={() => setEditingId(comment.id)}
              onCancelEdit={() => setEditingId(null)}
              onSaveEdit={(body) => update.mutateAsync({ commentId: comment.id, body })}
              onPasteImage={handlePasteImage}
              onDelete={() => remove.mutate(comment.id)}
            />
          ))}
        </div>
      )}

      {mutationError && <FieldError>{errorMessage(mutationError)}</FieldError>}

      {canComment && (
        <CommentEditor
          people={people}
          submitLabel="Comment"
          pendingLabel="Posting…"
          pending={create.isPending}
          placeholder="Write a comment… Type @ to mention someone"
          onPasteImage={handlePasteImage}
          onSubmit={(body) => create.mutateAsync(body)}
        />
      )}
    </section>
  )
}

function CommentRow({
  comment,
  people,
  editing,
  saving,
  deleting,
  onStartEdit,
  onCancelEdit,
  onSaveEdit,
  onPasteImage,
  onDelete
}: {
  readonly comment: Comment
  readonly people: ReadonlyArray<User>
  readonly editing: boolean
  readonly saving: boolean
  readonly deleting: boolean
  readonly onStartEdit: () => void
  readonly onCancelEdit: () => void
  readonly onSaveEdit: (body: RichText) => Promise<unknown>
  readonly onPasteImage?: ((file: File) => Promise<PastedImageResult>) | undefined
  readonly onDelete: () => void
}) {
  return (
    <article className="flex flex-col gap-1.5 rounded-lg border border-border bg-background/40 px-3.5 py-3">
      <div className="flex items-center gap-2">
        <UserAvatar
          name={comment.author.name}
          image={comment.author.image}
          className="size-5 text-[9px]"
        />
        <span className="font-medium">{comment.author.name}</span>
        <span className="text-xs text-muted-foreground tabular-nums">
          {relativeTime(comment.createdAt)}
        </span>
        {comment.editedAt && <span className="text-xs text-muted-foreground">(edited)</span>}
        <span className="ml-auto flex items-center gap-0.5">
          {comment.canEdit && !editing && (
            <Button
              type="button"
              variant="ghost"
              size="icon-xs"
              aria-label="Edit comment"
              className="text-muted-foreground"
              onClick={onStartEdit}
            >
              <PencilIcon />
            </Button>
          )}
          {comment.canDelete && (
            <Button
              type="button"
              variant="ghost"
              size="icon-xs"
              aria-label="Delete comment"
              className="text-muted-foreground hover:text-destructive"
              loading={deleting}
              onClick={onDelete}
            >
              {!deleting && <Trash2Icon />}
            </Button>
          )}
        </span>
      </div>

      {editing ? (
        <CommentEditor
          initialValue={comment.body}
          people={people}
          submitLabel="Save"
          pendingLabel="Saving…"
          pending={saving}
          onCancel={onCancelEdit}
          onPasteImage={onPasteImage}
          onSubmit={onSaveEdit}
        />
      ) : (
        <CommentReadOnlyBody body={comment.body} />
      )}
    </article>
  )
}

function CommentReadOnlyBody({ body }: { readonly body: RichText }) {
  const editor = useEditor({
    extensions,
    content: body as JSONContent,
    editable: false,
    immediatelyRender: true,
    editorProps: { attributes: { class: "tiptap-content text-sm outline-none" } }
  })

  useEffect(() => {
    editor?.commands.setContent(body as JSONContent, { emitUpdate: false })
  }, [editor, body])

  return <EditorContent editor={editor} />
}

function CommentEditor({
  initialValue,
  people,
  submitLabel,
  pendingLabel,
  pending,
  placeholder = "Write a comment…",
  onCancel,
  onPasteImage,
  onSubmit
}: {
  readonly initialValue?: RichText
  readonly people: ReadonlyArray<User>
  readonly submitLabel: string
  readonly pendingLabel: string
  readonly pending: boolean
  readonly placeholder?: string
  readonly onCancel?: () => void
  readonly onPasteImage?: ((file: File) => Promise<PastedImageResult>) | undefined
  readonly onSubmit: (body: RichText) => Promise<unknown>
}) {
  const [mention, setMention] = useState<MentionMatch | null>(null)
  const [selectedIndex, setSelectedIndex] = useState(0)
  const [uploadingCount, setUploadingCount] = useState(0)
  const [pasteError, setPasteError] = useState<string | null>(null)
  const submittingRef = useRef(false)
  const pasteImageRef = useRef(onPasteImage)
  pasteImageRef.current = onPasteImage
  const imageInputRef = useRef<HTMLInputElement>(null)
  const handleImagesRef = useRef<(files: ReadonlyArray<File>) => Promise<void>>(async () => {})

  const matches = useMemo(() => {
    if (!mention) return []
    const q = mention.query.toLowerCase()
    return people
      .filter((p) => p.name.toLowerCase().includes(q) || p.email.toLowerCase().includes(q))
      .slice(0, 6)
  }, [mention, people])

  const mentionRef = useRef(mention)
  mentionRef.current = mention
  const matchesRef = useRef(matches)
  matchesRef.current = matches
  const selectedIndexRef = useRef(selectedIndex)
  selectedIndexRef.current = selectedIndex
  const submitFnRef = useRef<() => void>(() => {})

  const editor = useEditor({
    extensions,
    content: (initialValue as JSONContent | undefined) ?? "",
    immediatelyRender: true,
    editorProps: {
      attributes: {
        class: "tiptap-content min-h-14 text-sm outline-none",
        "aria-label": submitLabel === "Save" ? "Edit comment" : "New comment"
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
        const activeMention = mentionRef.current
        const list = matchesRef.current
        if (activeMention && list.length > 0) {
          if (event.key === "ArrowDown") {
            event.preventDefault()
            setSelectedIndex((i) => (i + 1) % list.length)
            return true
          }
          if (event.key === "ArrowUp") {
            event.preventDefault()
            setSelectedIndex((i) => (i - 1 + list.length) % list.length)
            return true
          }
          if (event.key === "Enter" || event.key === "Tab") {
            const chosen = list[selectedIndexRef.current % list.length]
            if (chosen && editor) {
              event.preventDefault()
              insertMention(editor, activeMention, chosen)
              setMention(null)
              return true
            }
          }
          if (event.key === "Escape") {
            event.preventDefault()
            setMention(null)
            return true
          }
        }
        if ((event.metaKey || event.ctrlKey) && event.key === "Enter") {
          event.preventDefault()
          event.stopPropagation()
          submitFnRef.current()
          return true
        }
        return false
      }
    },
    onUpdate: ({ editor: current }) => {
      const next = detectMentionQuery(current)
      setMention(next)
      setSelectedIndex(0)
    },
    onSelectionUpdate: ({ editor: current }) => {
      const next = detectMentionQuery(current)
      setMention(next)
      setSelectedIndex(0)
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

  const empty =
    useEditorState({
      editor,
      selector: (ctx) => (ctx.editor ? isCommentDocEmpty(ctx.editor.getJSON() as RichText) : true)
    }) ?? true

  const handleSubmit = async () => {
    if (!editor || pending || submittingRef.current) return
    const doc = editor.getJSON() as RichText
    if (isCommentDocEmpty(doc)) return
    submittingRef.current = true
    try {
      await onSubmit(doc)
      if (!initialValue) {
        editor.commands.clearContent(false)
        setMention(null)
      }
    } finally {
      submittingRef.current = false
    }
  }
  submitFnRef.current = () => void handleSubmit()

  return (
    <div className="relative flex flex-col rounded-lg border border-input bg-background/60 focus-within:border-ring focus-within:ring-1 focus-within:ring-ring/40">
      <div className="relative px-3 py-2.5">
        {empty && (
          <p
            aria-hidden="true"
            className="pointer-events-none absolute top-2.5 left-3 text-sm text-muted-foreground/60 select-none"
          >
            {placeholder}
          </p>
        )}
        <EditorContent editor={editor} />
      </div>

      {mention && matches.length > 0 && (
        <div
          role="listbox"
          aria-label="Mention someone"
          className="absolute bottom-full left-2 z-50 mb-1 w-64 overflow-hidden rounded-md border bg-popover p-1 shadow-md"
        >
          {matches.map((person, index) => {
            const active = index === selectedIndex % matches.length
            return (
              <button
                key={person.id}
                type="button"
                role="option"
                aria-selected={active}
                onMouseDown={(e) => {
                  e.preventDefault()
                  if (editor) {
                    insertMention(editor, mention, person)
                    setMention(null)
                  }
                }}
                className={`flex w-full items-center gap-2 rounded-sm px-2 py-1.5 text-left text-sm ${
                  active ? "bg-accent text-foreground" : "text-muted-foreground hover:bg-accent"
                }`}
              >
                <UserAvatar name={person.name} image={person.image} className="size-5 text-[9px]" />
                <span className="truncate font-medium text-foreground">{person.name}</span>
                <span className="ml-auto truncate text-xs text-muted-foreground">
                  {person.email}
                </span>
              </button>
            )
          })}
        </div>
      )}

      <div className="flex items-center justify-between border-t border-border px-2.5 py-1.5">
        <div className="flex items-center gap-1">
          <Button
            type="button"
            variant="ghost"
            size="xs"
            className="text-muted-foreground"
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => {
              if (!editor) return
              editor.chain().focus().insertContent("@").run()
            }}
          >
            <AtSignIcon />
            Mention
          </Button>
          {onPasteImage && (
            <>
              <input
                ref={imageInputRef}
                type="file"
                accept="image/*"
                multiple
                className="sr-only"
                aria-label="Attach image to comment"
                onChange={(e) => void handleImagesRef.current(Array.from(e.target.files ?? []))}
              />
              <Button
                type="button"
                variant="ghost"
                size="xs"
                className="text-muted-foreground"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => imageInputRef.current?.click()}
              >
                <ImagePlusIcon />
                Image
              </Button>
            </>
          )}
          {uploadingCount > 0 && (
            <span className="ml-1 inline-flex items-center gap-1 text-xs text-muted-foreground">
              <Loader2Icon className="size-3 animate-spin text-primary" />
              Uploading…
            </span>
          )}
        </div>
        <div className="flex items-center gap-1.5">
          {onCancel && (
            <Button type="button" variant="ghost" size="sm" onClick={onCancel}>
              Cancel
            </Button>
          )}
          <Button
            type="button"
            size="sm"
            disabled={empty || uploadingCount > 0}
            loading={pending}
            onClick={() => void handleSubmit()}
          >
            {pending ? pendingLabel : submitLabel}
          </Button>
        </div>
      </div>
      {pasteError && <FieldError className="px-3 pb-2">{pasteError}</FieldError>}
    </div>
  )
}
