import { Schema } from "effect"
import { HttpApiEndpoint, HttpApiGroup } from "effect/http-api"
import { Authentication, User } from "./Auth.ts"
import { Forbidden, NotFound, ValidationError } from "./Errors.ts"
import { AttachmentId, TaskId } from "./Ids.ts"

/** Maximum size for a single uploaded file (25 MB). */
export const MaxAttachmentSizeBytes = 25 * 1024 * 1024

export const AttachmentFilename = Schema.String.check(
  Schema.isTrimmed({ message: "Remove leading and trailing spaces" }),
  Schema.isBetweenLength(1, 255, { message: "Filename must be 1 to 255 characters" })
)

export const AttachmentContentType = Schema.String.check(
  Schema.isBetweenLength(1, 200, { message: "Invalid content type" })
)

export const AttachmentSizeBytes = Schema.Int.check(
  Schema.isBetween(
    { minimum: 1, maximum: MaxAttachmentSizeBytes },
    { message: "File must be between 1 byte and 25 MB" }
  )
)

/** A confirmed attachment on a task. */
export class Attachment extends Schema.Class<Attachment>("Attachment")({
  id: AttachmentId,
  taskId: TaskId,
  uploader: User,
  filename: Schema.String,
  contentType: Schema.String,
  sizeBytes: Schema.Int,
  createdAt: Schema.Date,
  /** Whether the current user may delete this attachment (uploader or `attachment:delete_any`). */
  canDelete: Schema.Boolean
}) {}

export const RequestAttachmentUpload = Schema.Struct({
  filename: AttachmentFilename,
  contentType: AttachmentContentType,
  sizeBytes: AttachmentSizeBytes
})
export type RequestAttachmentUpload = typeof RequestAttachmentUpload.Type

/** Presigned PUT URL for uploading a file directly to S3 / R2. */
export class AttachmentUpload extends Schema.Class<AttachmentUpload>("AttachmentUpload")({
  attachment: Attachment,
  uploadUrl: Schema.String,
  expiresAt: Schema.Date
}) {}

/** Short-lived presigned GET URL with Content-Disposition for downloading a file. */
export class AttachmentDownload extends Schema.Class<AttachmentDownload>("AttachmentDownload")({
  url: Schema.String,
  expiresAt: Schema.Date
}) {}

export class AttachmentsApi extends HttpApiGroup.make("attachments")
  .add(
    HttpApiEndpoint.get("list", "/tasks/:taskId/attachments", {
      params: { taskId: TaskId },
      success: Schema.Array(Attachment),
      error: NotFound
    }),
    HttpApiEndpoint.post("requestUpload", "/tasks/:taskId/attachments", {
      params: { taskId: TaskId },
      payload: RequestAttachmentUpload,
      success: AttachmentUpload,
      error: [NotFound, Forbidden, ValidationError]
    }),
    HttpApiEndpoint.post("confirm", "/attachments/:attachmentId/confirm", {
      params: { attachmentId: AttachmentId },
      success: Attachment,
      error: [NotFound, Forbidden, ValidationError]
    }),
    HttpApiEndpoint.get("download", "/attachments/:attachmentId/download", {
      params: { attachmentId: AttachmentId },
      query: { inline: Schema.optional(Schema.Literals(["true", "false"])) },
      success: AttachmentDownload,
      error: NotFound
    }),
    HttpApiEndpoint.delete("delete", "/attachments/:attachmentId", {
      params: { attachmentId: AttachmentId },
      error: [NotFound, Forbidden]
    })
  )
  .middleware(Authentication) {}
