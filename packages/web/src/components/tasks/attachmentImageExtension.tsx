import { useQuery } from "@tanstack/react-query"
import type { AttachmentId } from "@tasuki/domain/Ids"
import type { RichText } from "@tasuki/domain/Tasks"
import {
  mergeAttributes,
  Node,
  type NodeViewProps,
  NodeViewWrapper,
  ReactNodeViewRenderer
} from "@tiptap/react"
import { ImageOffIcon, Loader2Icon } from "lucide-react"
import { attachmentInlineUrlQuery } from "../../lib/collaboration.ts"

/**
 * Block image node backed by a Tasuki task attachment.
 * Stores the permanent `attachmentId` (never an expiring presigned S3 URL) and
 * resolves a short-lived inline presigned URL when rendered.
 * On the New task page (before a task ID exists), it holds a temporary
 * `pendingId` + `previewUrl` that gets swapped to `attachmentId` on submit.
 */
export const AttachmentImageNode = Node.create({
  name: "attachmentImage",
  group: "block",
  atom: true,
  draggable: true,

  addAttributes() {
    return {
      attachmentId: { default: null },
      pendingId: { default: null },
      previewUrl: { default: null },
      alt: { default: null }
    }
  },

  parseHTML() {
    return [{ tag: 'figure[data-type="attachment-image"]' }]
  },

  renderHTML({ HTMLAttributes }) {
    return ["figure", mergeAttributes({ "data-type": "attachment-image" }, HTMLAttributes)]
  },

  addNodeView() {
    return ReactNodeViewRenderer(AttachmentImageView)
  }
})

function AttachmentImageView({ node }: NodeViewProps) {
  const attachmentId = (node.attrs.attachmentId as AttachmentId | null) ?? null
  const previewUrl = (node.attrs.previewUrl as string | null) ?? null
  const alt = (node.attrs.alt as string | null) ?? "Attached image"

  const resolved = useQuery({
    ...attachmentInlineUrlQuery(attachmentId ?? ("" as AttachmentId)),
    enabled: attachmentId !== null && previewUrl === null
  })

  const src = previewUrl ?? resolved.data?.url ?? null

  return (
    <NodeViewWrapper as="figure" className="my-2 not-prose" contentEditable={false}>
      {src ? (
        <a
          href={src}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-block max-w-full overflow-hidden rounded-lg border border-border bg-muted/40 transition-colors hover:border-input"
        >
          <img src={src} alt={alt} className="block max-h-96 max-w-full object-contain" />
        </a>
      ) : resolved.isError ? (
        <span className="inline-flex items-center gap-1.5 rounded-md border border-border bg-muted/40 px-2.5 py-1.5 text-xs text-muted-foreground">
          <ImageOffIcon className="size-3.5" />
          Image unavailable ({alt})
        </span>
      ) : (
        <span className="inline-flex items-center gap-1.5 rounded-md border border-border bg-muted/40 px-2.5 py-1.5 text-xs text-muted-foreground">
          <Loader2Icon className="size-3.5 animate-spin" />
          Loading {alt}…
        </span>
      )}
    </NodeViewWrapper>
  )
}

const mimeToExt: Record<string, string> = {
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/gif": "gif",
  "image/webp": "webp",
  "image/svg+xml": "svg",
  "image/avif": "avif"
}

let pasteCounter = 0

/**
 * Extracts image files from a paste event's clipboardData and gives generic
 * clipboard names (like `image.png`) a unique timestamped filename.
 */
export const extractPastedImages = (clipboardData: DataTransfer | null): Array<File> => {
  if (!clipboardData) return []
  const raw: Array<File> = []
  for (const item of Array.from(clipboardData.items ?? [])) {
    if (item.kind === "file" && item.type.startsWith("image/")) {
      const file = item.getAsFile()
      if (file) raw.push(file)
    }
  }
  if (raw.length === 0 && clipboardData.files) {
    for (const file of Array.from(clipboardData.files)) {
      if (file.type.startsWith("image/")) raw.push(file)
    }
  }
  if (raw.length === 0) return []

  const now = new Date()
  const stamp = [
    String(now.getHours()).padStart(2, "0"),
    String(now.getMinutes()).padStart(2, "0"),
    String(now.getSeconds()).padStart(2, "0")
  ].join("")

  return raw.map((file) => {
    const generic = !file.name || /^image\.\w+$/i.test(file.name)
    if (!generic) return file
    const ext = mimeToExt[file.type] ?? "png"
    pasteCounter += 1
    return new File([file], `pasted-image-${stamp}-${pasteCounter}.${ext}`, {
      type: file.type || "image/png",
      lastModified: file.lastModified
    })
  })
}

/**
 * Replaces temporary `pendingId` / `previewUrl` attachmentImage nodes with
 * persisted `attachmentId` attrs (and drops any whose pending file was removed).
 */
export const resolvePendingImagesInDoc = (
  doc: RichText,
  uploaded: ReadonlyMap<string, { readonly id: AttachmentId; readonly filename: string }>
): RichText => {
  const transform = (node: unknown): unknown => {
    if (!node || typeof node !== "object") return node
    const record = node as Record<string, unknown>
    if (record.type === "attachmentImage" && record.attrs && typeof record.attrs === "object") {
      const attrs = record.attrs as Record<string, unknown>
      if (typeof attrs.pendingId === "string") {
        const mapped = uploaded.get(attrs.pendingId)
        if (!mapped) return null
        return {
          type: "attachmentImage",
          attrs: { attachmentId: mapped.id, alt: mapped.filename }
        }
      }
      return {
        type: "attachmentImage",
        attrs: { attachmentId: attrs.attachmentId ?? null, alt: attrs.alt ?? null }
      }
    }
    if (Array.isArray(record.content)) {
      const nextContent = record.content.map(transform).filter((child) => child !== null)
      return { ...record, content: nextContent }
    }
    return record
  }
  return transform(doc) as RichText
}
