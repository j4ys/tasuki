import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { MaxAttachmentSizeBytes } from "@tasuki/domain/Attachments"
import type { Board } from "@tasuki/domain/Boards"
import type { AttachmentId, TaskId } from "@tasuki/domain/Ids"
import { Button } from "@tasuki/ui/components/button"
import { FieldError } from "@tasuki/ui/components/field"
import { DownloadIcon, Loader2Icon, PaperclipIcon, Trash2Icon, UploadIcon } from "lucide-react"
import { type DragEvent, useRef, useState } from "react"
import { callApi } from "../../lib/api.ts"
import { attachmentsQuery, formatBytes, uploadTaskAttachment } from "../../lib/collaboration.ts"
import { errorMessage } from "../../lib/errors.ts"

export function AttachmentSection({
  board,
  taskId
}: {
  readonly board: Board
  readonly taskId: TaskId
}) {
  const queryClient = useQueryClient()
  const attachments = useQuery(attachmentsQuery(taskId))
  const canUpload = board.permissions.includes("attachment:upload")
  const inputRef = useRef<HTMLInputElement>(null)
  const [dragging, setDragging] = useState(false)
  const [uploading, setUploading] = useState(false)
  const [uploadError, setUploadError] = useState<string | null>(null)
  const [downloadingId, setDownloadingId] = useState<AttachmentId | null>(null)
  const [deletingId, setDeletingId] = useState<AttachmentId | null>(null)

  const refresh = () =>
    queryClient.invalidateQueries({ queryKey: attachmentsQuery(taskId).queryKey })

  const remove = useMutation({
    mutationFn: (attachmentId: AttachmentId) =>
      callApi((client) => client.attachments.delete({ params: { attachmentId } })),
    onMutate: (attachmentId) => setDeletingId(attachmentId),
    onSettled: () => setDeletingId(null),
    onSuccess: refresh
  })

  const uploadFiles = async (files: ReadonlyArray<File>) => {
    if (files.length === 0 || uploading) return
    setUploadError(null)
    setUploading(true)
    try {
      for (const file of files) {
        if (file.size === 0) {
          throw new Error(`"${file.name}" is empty.`)
        }
        if (file.size > MaxAttachmentSizeBytes) {
          throw new Error(`"${file.name}" is larger than 25 MB.`)
        }
        await uploadTaskAttachment(taskId, file)
      }
      await refresh()
    } catch (err) {
      setUploadError(errorMessage(err))
    } finally {
      setUploading(false)
      if (inputRef.current) inputRef.current.value = ""
    }
  }

  const download = async (attachmentId: AttachmentId) => {
    setDownloadingId(attachmentId)
    setUploadError(null)
    try {
      const { url } = await callApi((client) =>
        client.attachments.download({ params: { attachmentId }, query: {} })
      )
      window.open(url, "_blank", "noopener,noreferrer")
    } catch (err) {
      setUploadError(errorMessage(err))
    } finally {
      setDownloadingId(null)
    }
  }

  const onDrop = (event: DragEvent<HTMLDivElement>) => {
    event.preventDefault()
    setDragging(false)
    if (!canUpload) return
    void uploadFiles(Array.from(event.dataTransfer.files))
  }

  const list = attachments.data ?? []
  if (!canUpload && list.length === 0 && !attachments.isPending) return null

  return (
    <section className="flex flex-col gap-2">
      <div className="flex items-center gap-2">
        <h3 className="font-semibold">Attachments</h3>
        {list.length > 0 && (
          <span className="text-xs text-muted-foreground tabular-nums">{list.length}</span>
        )}
      </div>

      {attachments.isError && <FieldError>{errorMessage(attachments.error)}</FieldError>}

      {list.length > 0 && (
        <div className="flex flex-col gap-1.5">
          {list.map((att) => (
            <div
              key={att.id}
              className="flex items-center gap-2 rounded-lg border border-border bg-background/50 px-3 py-2"
            >
              <PaperclipIcon className="size-3.5 shrink-0 text-muted-foreground" />
              <span className="min-w-0 flex-1 truncate font-medium">{att.filename}</span>
              <span className="shrink-0 text-xs text-muted-foreground tabular-nums">
                {formatBytes(att.sizeBytes)}
              </span>
              <Button
                type="button"
                variant="ghost"
                size="icon-xs"
                aria-label={`Download ${att.filename}`}
                className="text-muted-foreground"
                loading={downloadingId === att.id}
                onClick={() => void download(att.id)}
              >
                {downloadingId !== att.id && <DownloadIcon />}
              </Button>
              {att.canDelete && (
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-xs"
                  aria-label={`Delete ${att.filename}`}
                  className="text-muted-foreground hover:text-destructive"
                  loading={remove.isPending && deletingId === att.id}
                  onClick={() => remove.mutate(att.id)}
                >
                  {!(remove.isPending && deletingId === att.id) && <Trash2Icon />}
                </Button>
              )}
            </div>
          ))}
        </div>
      )}

      {canUpload && (
        // biome-ignore lint/a11y/noStaticElementInteractions: dropzone wraps an accessible browse button
        <div
          onDragOver={(e) => {
            e.preventDefault()
            setDragging(true)
          }}
          onDragLeave={() => setDragging(false)}
          onDrop={onDrop}
          className={`flex items-center justify-center gap-1.5 rounded-lg border border-dashed px-4 py-3 text-xs text-muted-foreground transition-colors ${
            dragging ? "border-primary bg-selected/50 text-foreground" : "border-input"
          }`}
        >
          <input
            ref={inputRef}
            type="file"
            multiple
            className="sr-only"
            aria-label="Upload attachment"
            onChange={(e) => void uploadFiles(Array.from(e.target.files ?? []))}
          />
          {uploading ? (
            <>
              <Loader2Icon className="size-3.5 animate-spin text-primary" />
              <span>Uploading…</span>
            </>
          ) : (
            <>
              <UploadIcon className="size-3.5" />
              <span>Drop files here or</span>
              <button
                type="button"
                onClick={() => inputRef.current?.click()}
                className="font-medium text-primary hover:underline"
              >
                browse
              </button>
            </>
          )}
        </div>
      )}

      {(uploadError || remove.isError) && (
        <FieldError>{uploadError ?? errorMessage(remove.error)}</FieldError>
      )}
    </section>
  )
}
