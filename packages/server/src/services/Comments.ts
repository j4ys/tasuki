import { type CurrentUser, User, UserId } from "@tasuki/domain/Auth"
import { Comment, type CreateComment, type UpdateComment } from "@tasuki/domain/Comments"
import { Forbidden, NotFound, ValidationError } from "@tasuki/domain/Errors"
import type { BoardId, CommentId, TaskId } from "@tasuki/domain/Ids"
import type { RichText } from "@tasuki/domain/Tasks"
import { Context, Effect, Layer, Schema } from "effect"
import { SqlClient } from "effect/sql"
import { Audit } from "./Audit.ts"
import { Authz, type BoardAccess } from "./Authz.ts"
import { type NotificationInput, Notifications } from "./Notifications.ts"

const decodeUserId = Schema.decodeUnknownOption(UserId)

/** Extracts unique UUID mention node IDs from a Tiptap document. */
export const extractMentionIds = (doc: RichText): Array<UserId> => {
  const found = new Set<UserId>()
  const walk = (node: unknown) => {
    if (!node || typeof node !== "object") return
    const record = node as Record<string, unknown>
    if (record.type === "mention" && record.attrs && typeof record.attrs === "object") {
      const id = (record.attrs as Record<string, unknown>).id
      const parsed = decodeUserId(id)
      if (parsed._tag === "Some") found.add(parsed.value)
    }
    if (Array.isArray(record.content)) {
      for (const child of record.content) walk(child)
    }
  }
  walk(doc)
  return [...found]
}

/** True when a Tiptap comment document contains no text or mention nodes. */
export const isCommentEmpty = (doc: RichText): boolean => {
  const hasContent = (node: unknown): boolean => {
    if (!node || typeof node !== "object") return false
    const record = node as Record<string, unknown>
    if (
      record.type === "text" &&
      typeof record.text === "string" &&
      record.text.trim().length > 0
    ) {
      return true
    }
    if (record.type === "mention" || record.type === "attachmentImage") return true
    if (Array.isArray(record.content)) {
      return record.content.some(hasContent)
    }
    return false
  }
  return !hasContent(doc)
}

interface CommentRow {
  readonly id: CommentId
  readonly taskId: TaskId
  readonly authorId: UserId
  readonly authorEmail: string
  readonly authorName: string
  readonly authorImage: string | null
  readonly body: RichText
  readonly mentions: Array<UserId>
  readonly createdAt: Date
  readonly editedAt: Date | null
}

interface TaskContextRow {
  readonly id: TaskId
  readonly boardId: BoardId
  readonly orgSlug: string
  readonly boardKey: string
  readonly boardName: string
  readonly key: string
  readonly title: string
  readonly assigneeId: UserId | null
}

const toComment = (access: BoardAccess, row: CommentRow) => {
  const active = access.board.archivedAt === null
  const isAuthor = row.authorId === access.userId
  return new Comment({
    id: row.id,
    taskId: row.taskId,
    author: new User({
      id: row.authorId,
      email: row.authorEmail,
      name: row.authorName,
      image: row.authorImage
    }),
    body: row.body,
    mentions: row.mentions,
    createdAt: row.createdAt,
    editedAt: row.editedAt,
    canEdit: active && isAuthor,
    canDelete: active && (isAuthor || access.permissions.has("comment:delete_any"))
  })
}

export class Comments extends Context.Service<
  Comments,
  {
    readonly list: (taskId: TaskId) => Effect.Effect<ReadonlyArray<Comment>, NotFound, CurrentUser>
    readonly create: (
      taskId: TaskId,
      input: CreateComment
    ) => Effect.Effect<Comment, NotFound | Forbidden | ValidationError, CurrentUser>
    readonly update: (
      commentId: CommentId,
      input: UpdateComment
    ) => Effect.Effect<Comment, NotFound | Forbidden | ValidationError, CurrentUser>
    readonly delete: (
      commentId: CommentId
    ) => Effect.Effect<void, NotFound | Forbidden, CurrentUser>
  }
>()("tasuki/server/Comments") {
  static readonly layer = Layer.effect(
    Comments,
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient
      const authz = yield* Authz
      const audit = yield* Audit
      const notifications = yield* Notifications

      const taskContext = (taskId: TaskId) =>
        sql<TaskContextRow>`
          SELECT t.id, t.board_id, o.slug AS org_slug, b.key AS board_key, b.name AS board_name,
                 b.key || '-' || t.number AS key, t.title, t.assignee_id
          FROM tasks t
          JOIN boards b ON b.id = t.board_id
          JOIN organizations o ON o.id = b.org_id
          WHERE t.id = ${taskId} AND t.archived_at IS NULL
        `.pipe(
          Effect.orDie,
          Effect.flatMap(([row]) =>
            row ? Effect.succeed(row) : Effect.fail(new NotFound({ message: "Task not found" }))
          )
        )

      const selectComments = sql`
        SELECT c.id, c.task_id, c.author_id,
               u.email AS author_email, u.name AS author_name, u.image AS author_image,
               c.body, c.mentions::text[] AS mentions, c.created_at, c.edited_at
        FROM comments c
        JOIN users u ON u.id = c.author_id
      `

      const loadComment = (commentId: CommentId) =>
        sql<CommentRow & { boardId: BoardId }>`
          SELECT c.id, c.task_id, c.author_id,
                 u.email AS author_email, u.name AS author_name, u.image AS author_image,
                 c.body, c.mentions::text[] AS mentions, c.created_at, c.edited_at,
                 t.board_id
          FROM comments c
          JOIN users u ON u.id = c.author_id
          JOIN tasks t ON t.id = c.task_id
          WHERE c.id = ${commentId} AND c.deleted_at IS NULL AND t.archived_at IS NULL
        `.pipe(
          Effect.orDie,
          Effect.flatMap(([row]) =>
            row ? Effect.succeed(row) : Effect.fail(new NotFound({ message: "Comment not found" }))
          )
        )

      /** Keep only mentioned users who can actually view the board. */
      const filterVisibleMentions = (boardId: BoardId, body: RichText) =>
        Effect.gen(function* () {
          const candidates = extractMentionIds(body)
          const allowed: Array<UserId> = []
          for (const userId of candidates) {
            const visible = yield* authz.boardAccessFor(boardId, userId).pipe(
              Effect.as(true),
              Effect.catchTag("NotFound", () => Effect.succeed(false))
            )
            if (visible) allowed.push(userId)
          }
          return allowed
        })

      const list = Effect.fn("Comments.list")(function* (taskId: TaskId) {
        const task = yield* taskContext(taskId)
        const access = yield* authz.boardAccess(task.boardId)
        const rows = yield* sql<CommentRow>`
          ${selectComments}
          WHERE c.task_id = ${taskId} AND c.deleted_at IS NULL
          ORDER BY c.created_at ASC, c.id ASC
        `.pipe(Effect.orDie)
        return rows.map((row) => toComment(access, row))
      })

      const create = Effect.fn("Comments.create")(function* (taskId: TaskId, input: CreateComment) {
        if (isCommentEmpty(input.body)) {
          return yield* new ValidationError({ message: "Comment can't be empty." })
        }
        const task = yield* taskContext(taskId)
        const access = yield* authz.requireBoard(task.boardId, "comment:create")
        const mentions = yield* filterVisibleMentions(task.boardId, input.body)

        const commentId = yield* sql
          .withTransaction(
            Effect.gen(function* () {
              const [row] = yield* sql<{ id: CommentId }>`
                INSERT INTO comments (task_id, author_id, body, mentions)
                VALUES (${taskId}, ${access.userId}, ${JSON.stringify(input.body)}::jsonb, ${mentions}::uuid[])
                RETURNING id
              `
              if (!row) return yield* Effect.die("INSERT comment returned no row")

              // Commenting automatically watches the task.
              yield* sql`
                INSERT INTO task_watchers (task_id, user_id)
                VALUES (${taskId}, ${access.userId})
                ON CONFLICT DO NOTHING
              `

              const watchers = yield* sql<{ userId: UserId }>`
                SELECT user_id FROM task_watchers WHERE task_id = ${taskId}
              `

              const payload = {
                orgSlug: task.orgSlug,
                boardKey: task.boardKey,
                boardName: task.boardName,
                taskKey: task.key,
                taskTitle: task.title,
                commentId: row.id
              }

              const entries: Array<NotificationInput> = []
              const mentionedSet = new Set<UserId>(mentions)

              for (const userId of mentions) {
                entries.push({
                  userId,
                  orgId: access.orgId,
                  kind: "mention",
                  entityType: "task",
                  entityId: taskId,
                  actorId: access.userId,
                  payload
                })
              }

              // Notify assignee and watchers (excluding anyone already notified as a mention).
              const subscribers = new Set<UserId>(watchers.map((w) => w.userId))
              if (task.assigneeId) subscribers.add(task.assigneeId)
              for (const userId of subscribers) {
                if (mentionedSet.has(userId)) continue
                entries.push({
                  userId,
                  orgId: access.orgId,
                  kind: "comment",
                  entityType: "task",
                  entityId: taskId,
                  actorId: access.userId,
                  payload
                })
              }

              yield* notifications.notify(entries)
              yield* audit.log({
                orgId: access.orgId,
                boardId: task.boardId,
                actorId: access.userId,
                entityType: "comment",
                entityId: row.id,
                action: "comment.created",
                diff: { taskKey: task.key, mentionsCount: mentions.length }
              })
              return row.id
            })
          )
          .pipe(Effect.orDie)

        const [created] = yield* sql<CommentRow>`
          ${selectComments} WHERE c.id = ${commentId}
        `.pipe(Effect.orDie)
        if (!created) return yield* Effect.die("comment disappeared")
        return toComment(access, created)
      })

      const update = Effect.fn("Comments.update")(function* (
        commentId: CommentId,
        input: UpdateComment
      ) {
        if (isCommentEmpty(input.body)) {
          return yield* new ValidationError({ message: "Comment can't be empty." })
        }
        const existing = yield* loadComment(commentId)
        const access = yield* authz.boardAccess(existing.boardId)
        if (access.board.archivedAt !== null) {
          return yield* new Forbidden({ message: "This board is archived. Restore it first." })
        }
        if (existing.authorId !== access.userId) {
          return yield* new Forbidden({ message: "Only the author can edit this comment." })
        }

        const mentions = yield* filterVisibleMentions(existing.boardId, input.body)
        const previousMentions = new Set<UserId>(existing.mentions)
        const newlyMentioned = mentions.filter((id) => !previousMentions.has(id))
        const task = yield* taskContext(existing.taskId)

        yield* sql
          .withTransaction(
            Effect.gen(function* () {
              yield* sql`
                UPDATE comments
                SET body = ${JSON.stringify(input.body)}::jsonb,
                    mentions = ${mentions}::uuid[],
                    edited_at = now()
                WHERE id = ${commentId}
              `
              if (newlyMentioned.length > 0) {
                yield* notifications.notify(
                  newlyMentioned.map((userId) => ({
                    userId,
                    orgId: access.orgId,
                    kind: "mention" as const,
                    entityType: "task",
                    entityId: existing.taskId,
                    actorId: access.userId,
                    payload: {
                      orgSlug: task.orgSlug,
                      boardKey: task.boardKey,
                      boardName: task.boardName,
                      taskKey: task.key,
                      taskTitle: task.title,
                      commentId
                    }
                  }))
                )
              }
              yield* audit.log({
                orgId: access.orgId,
                boardId: existing.boardId,
                actorId: access.userId,
                entityType: "comment",
                entityId: commentId,
                action: "comment.updated",
                diff: { taskKey: task.key }
              })
            })
          )
          .pipe(Effect.orDie)

        const [updated] = yield* sql<CommentRow>`
          ${selectComments} WHERE c.id = ${commentId}
        `.pipe(Effect.orDie)
        if (!updated) return yield* Effect.die("comment disappeared")
        return toComment(access, updated)
      })

      const remove = Effect.fn("Comments.delete")(function* (commentId: CommentId) {
        const existing = yield* loadComment(commentId)
        const access = yield* authz.boardAccess(existing.boardId)
        if (access.board.archivedAt !== null) {
          return yield* new Forbidden({ message: "This board is archived. Restore it first." })
        }
        const canDelete =
          existing.authorId === access.userId || access.permissions.has("comment:delete_any")
        if (!canDelete) {
          return yield* new Forbidden({ message: "You can't delete this comment." })
        }

        yield* sql
          .withTransaction(
            Effect.gen(function* () {
              yield* sql`UPDATE comments SET deleted_at = now() WHERE id = ${commentId}`
              yield* audit.log({
                orgId: access.orgId,
                boardId: existing.boardId,
                actorId: access.userId,
                entityType: "comment",
                entityId: commentId,
                action: "comment.deleted",
                diff: { taskId: existing.taskId }
              })
            })
          )
          .pipe(Effect.orDie)
      })

      return Comments.of({ list, create, update, delete: remove })
    })
  )
}
