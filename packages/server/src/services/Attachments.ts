import { randomUUID } from "node:crypto"
import {
  Attachment,
  AttachmentDownload,
  AttachmentUpload,
  MaxAttachmentSizeBytes,
  type RequestAttachmentUpload
} from "@tasuki/domain/Attachments"
import { type CurrentUser, User, type UserId } from "@tasuki/domain/Auth"
import { Forbidden, NotFound, ValidationError } from "@tasuki/domain/Errors"
import type { AttachmentId, BoardId, TaskId } from "@tasuki/domain/Ids"
import { Context, Effect, Layer, Option } from "effect"
import { SqlClient } from "effect/sql"
import { Audit } from "./Audit.ts"
import { Authz, type BoardAccess } from "./Authz.ts"
import { ObjectStorage } from "./ObjectStorage.ts"

interface AttachmentRow {
  readonly id: AttachmentId
  readonly taskId: TaskId
  readonly uploaderId: UserId
  readonly uploaderEmail: string
  readonly uploaderName: string
  readonly uploaderImage: string | null
  readonly objectKey: string
  readonly filename: string
  readonly contentType: string
  readonly sizeBytes: number
  readonly status: "pending" | "ready"
  readonly createdAt: Date
}

const toAttachment = (access: BoardAccess, row: AttachmentRow) => {
  const active = access.board.archivedAt === null
  return new Attachment({
    id: row.id,
    taskId: row.taskId,
    uploader: new User({
      id: row.uploaderId,
      email: row.uploaderEmail,
      name: row.uploaderName,
      image: row.uploaderImage
    }),
    filename: row.filename,
    contentType: row.contentType,
    sizeBytes: Number(row.sizeBytes),
    createdAt: row.createdAt,
    canDelete:
      active &&
      (row.uploaderId === access.userId || access.permissions.has("attachment:delete_any"))
  })
}

/** Strips path separators and unsafe characters for S3 object keys. */
const sanitizeKeySegment = (filename: string) =>
  filename
    .replace(/^.*[/\\]/, "")
    .replace(/[^a-zA-Z0-9._-]/g, "_")
    .slice(0, 120) || "file"

export class Attachments extends Context.Service<
  Attachments,
  {
    readonly list: (
      taskId: TaskId
    ) => Effect.Effect<ReadonlyArray<Attachment>, NotFound, CurrentUser>
    readonly requestUpload: (
      taskId: TaskId,
      input: RequestAttachmentUpload
    ) => Effect.Effect<AttachmentUpload, NotFound | Forbidden | ValidationError, CurrentUser>
    readonly confirm: (
      attachmentId: AttachmentId
    ) => Effect.Effect<Attachment, NotFound | Forbidden | ValidationError, CurrentUser>
    readonly download: (
      attachmentId: AttachmentId,
      options?: { readonly inline?: boolean }
    ) => Effect.Effect<AttachmentDownload, NotFound, CurrentUser>
    readonly delete: (
      attachmentId: AttachmentId
    ) => Effect.Effect<void, NotFound | Forbidden, CurrentUser>
    /** Deletes pending uploads older than `olderThanHours` (default 24h) and their S3 objects. */
    readonly cleanupPending: (olderThanHours?: number) => Effect.Effect<number>
  }
>()("tasuki/server/Attachments") {
  static readonly layer = Layer.effect(
    Attachments,
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient
      const authz = yield* Authz
      const audit = yield* Audit
      const storage = yield* ObjectStorage

      const taskBoard = (taskId: TaskId) =>
        sql<{ boardId: BoardId; key: string }>`
          SELECT t.board_id, b.key || '-' || t.number AS key
          FROM tasks t
          JOIN boards b ON b.id = t.board_id
          WHERE t.id = ${taskId} AND t.archived_at IS NULL
        `.pipe(
          Effect.orDie,
          Effect.flatMap(([row]) =>
            row ? Effect.succeed(row) : Effect.fail(new NotFound({ message: "Task not found" }))
          )
        )

      const selectAttachments = sql`
        SELECT a.id, a.task_id, a.uploader_id,
               u.email AS uploader_email, u.name AS uploader_name, u.image AS uploader_image,
               a.object_key, a.filename, a.content_type, a.size_bytes::int AS size_bytes,
               a.status, a.created_at
        FROM attachments a
        JOIN users u ON u.id = a.uploader_id
      `

      const loadAttachment = (attachmentId: AttachmentId) =>
        sql<AttachmentRow & { boardId: BoardId; taskKey: string }>`
          SELECT a.id, a.task_id, a.uploader_id,
                 u.email AS uploader_email, u.name AS uploader_name, u.image AS uploader_image,
                 a.object_key, a.filename, a.content_type, a.size_bytes::int AS size_bytes,
                 a.status, a.created_at, t.board_id, b.key || '-' || t.number AS task_key
          FROM attachments a
          JOIN users u ON u.id = a.uploader_id
          JOIN tasks t ON t.id = a.task_id
          JOIN boards b ON b.id = t.board_id
          WHERE a.id = ${attachmentId} AND t.archived_at IS NULL
        `.pipe(
          Effect.orDie,
          Effect.flatMap(([row]) =>
            row
              ? Effect.succeed(row)
              : Effect.fail(new NotFound({ message: "Attachment not found" }))
          )
        )

      const list = Effect.fn("Attachments.list")(function* (taskId: TaskId) {
        const task = yield* taskBoard(taskId)
        const access = yield* authz.boardAccess(task.boardId)
        const rows = yield* sql<AttachmentRow>`
          ${selectAttachments}
          WHERE a.task_id = ${taskId} AND a.status = 'ready'
          ORDER BY a.created_at ASC, a.id ASC
        `.pipe(Effect.orDie)
        return rows.map((row) => toAttachment(access, row))
      })

      const requestUpload = Effect.fn("Attachments.requestUpload")(function* (
        taskId: TaskId,
        input: RequestAttachmentUpload
      ) {
        const task = yield* taskBoard(taskId)
        const access = yield* authz.requireBoard(task.boardId, "attachment:upload")
        const safeName = sanitizeKeySegment(input.filename)
        const objectKey = `orgs/${access.orgId}/boards/${task.boardId}/tasks/${taskId}/${randomUUID()}/${safeName}`

        const presigned = yield* storage
          .presignPut({ key: objectKey, contentType: input.contentType, expiresInSeconds: 300 })
          .pipe(Effect.mapError((err) => new ValidationError({ message: err.message })))

        const [inserted] = yield* sql<{ id: AttachmentId }>`
          INSERT INTO attachments
            (task_id, uploader_id, object_key, filename, content_type, size_bytes, status)
          VALUES (
            ${taskId}, ${access.userId}, ${objectKey}, ${input.filename},
            ${input.contentType}, ${input.sizeBytes}, 'pending'
          )
          RETURNING id
        `.pipe(Effect.orDie)
        if (!inserted) return yield* Effect.die("INSERT attachment returned no row")

        const [row] = yield* sql<AttachmentRow>`
          ${selectAttachments} WHERE a.id = ${inserted.id}
        `.pipe(Effect.orDie)
        if (!row) return yield* Effect.die("attachment disappeared")

        return new AttachmentUpload({
          attachment: toAttachment(access, row),
          uploadUrl: presigned.url,
          expiresAt: presigned.expiresAt
        })
      })

      const confirm = Effect.fn("Attachments.confirm")(function* (attachmentId: AttachmentId) {
        const row = yield* loadAttachment(attachmentId)
        const access = yield* authz.requireBoard(row.boardId, "attachment:upload")
        if (row.uploaderId !== access.userId) {
          return yield* new Forbidden({ message: "Only the uploader can confirm this upload." })
        }
        if (row.status === "ready") return toAttachment(access, row)

        const head = yield* storage
          .head(row.objectKey)
          .pipe(Effect.mapError((err) => new ValidationError({ message: err.message })))
        if (Option.isNone(head)) {
          return yield* new ValidationError({
            message: "The uploaded file wasn't found in storage. Try uploading again."
          })
        }
        if (head.value.sizeBytes <= 0 || head.value.sizeBytes > MaxAttachmentSizeBytes) {
          yield* storage.delete(row.objectKey).pipe(Effect.ignore)
          yield* sql`DELETE FROM attachments WHERE id = ${attachmentId}`.pipe(Effect.orDie)
          return yield* new ValidationError({
            message: "The uploaded file exceeds the 25 MB limit."
          })
        }

        yield* sql
          .withTransaction(
            Effect.gen(function* () {
              yield* sql`
                UPDATE attachments
                SET status = 'ready', size_bytes = ${head.value.sizeBytes}
                WHERE id = ${attachmentId}
              `
              yield* audit.log({
                orgId: access.orgId,
                boardId: row.boardId,
                actorId: access.userId,
                entityType: "attachment",
                entityId: attachmentId,
                action: "attachment.uploaded",
                diff: {
                  taskKey: row.taskKey,
                  filename: row.filename,
                  sizeBytes: head.value.sizeBytes
                }
              })
            })
          )
          .pipe(Effect.orDie)

        const [ready] = yield* sql<AttachmentRow>`
          ${selectAttachments} WHERE a.id = ${attachmentId}
        `.pipe(Effect.orDie)
        if (!ready) return yield* Effect.die("attachment disappeared")
        return toAttachment(access, ready)
      })

      const download = Effect.fn("Attachments.download")(function* (
        attachmentId: AttachmentId,
        options?: { readonly inline?: boolean }
      ) {
        const row = yield* loadAttachment(attachmentId)
        yield* authz.boardAccess(row.boardId)
        if (row.status !== "ready") {
          return yield* new NotFound({ message: "Attachment not found" })
        }
        const presigned = yield* storage
          .presignGet({
            key: row.objectKey,
            filename: row.filename,
            inline: options?.inline ?? false,
            expiresInSeconds: 300
          })
          .pipe(Effect.orDie)
        return new AttachmentDownload({ url: presigned.url, expiresAt: presigned.expiresAt })
      })

      const remove = Effect.fn("Attachments.delete")(function* (attachmentId: AttachmentId) {
        const row = yield* loadAttachment(attachmentId)
        const access = yield* authz.boardAccess(row.boardId)
        if (access.board.archivedAt !== null) {
          return yield* new Forbidden({ message: "This board is archived. Restore it first." })
        }
        const canDelete =
          row.uploaderId === access.userId || access.permissions.has("attachment:delete_any")
        if (!canDelete) {
          return yield* new Forbidden({ message: "You can't delete this attachment." })
        }

        yield* sql
          .withTransaction(
            Effect.gen(function* () {
              yield* sql`DELETE FROM attachments WHERE id = ${attachmentId}`
              yield* audit.log({
                orgId: access.orgId,
                boardId: row.boardId,
                actorId: access.userId,
                entityType: "attachment",
                entityId: attachmentId,
                action: "attachment.deleted",
                diff: { taskKey: row.taskKey, filename: row.filename }
              })
            })
          )
          .pipe(Effect.orDie)

        // Best-effort object removal after DB commit so a storage glitch doesn't leave a zombie row.
        yield* storage
          .delete(row.objectKey)
          .pipe(
            Effect.catch((err) =>
              Effect.logWarning(`Failed to delete S3 object ${row.objectKey}: ${err.message}`)
            )
          )
      })

      const cleanupPending = Effect.fn("Attachments.cleanupPending")(function* (
        olderThanHours = 24
      ) {
        const stale = yield* sql<{ id: AttachmentId; objectKey: string }>`
          SELECT id, object_key FROM attachments
          WHERE status = 'pending'
            AND created_at < now() - (${olderThanHours} * interval '1 hour')
        `.pipe(Effect.orDie)
        for (const row of stale) {
          yield* storage.delete(row.objectKey).pipe(Effect.ignore)
          yield* sql`DELETE FROM attachments WHERE id = ${row.id} AND status = 'pending'`.pipe(
            Effect.orDie
          )
        }
        return stale.length
      })

      return Attachments.of({
        list,
        requestUpload,
        confirm,
        download,
        delete: remove,
        cleanupPending
      })
    })
  )
}
