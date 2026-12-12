import { Schema } from "effect"
import { HttpApiEndpoint, HttpApiGroup } from "effect/http-api"
import { Authentication, User, UserId } from "./Auth.ts"
import { Forbidden, NotFound, ValidationError } from "./Errors.ts"
import { CommentId, TaskId } from "./Ids.ts"
import { RichText } from "./Tasks.ts"

/** A comment on a task, with Tiptap rich text and board-visible mentions. */
export class Comment extends Schema.Class<Comment>("Comment")({
  id: CommentId,
  taskId: TaskId,
  author: User,
  body: RichText,
  mentions: Schema.Array(UserId),
  createdAt: Schema.Date,
  editedAt: Schema.NullOr(Schema.Date),
  /** Whether the current user may edit this comment (author, on a non-archived board). */
  canEdit: Schema.Boolean,
  /** Whether the current user may delete this comment (author or `comment:delete_any`). */
  canDelete: Schema.Boolean
}) {}

export const CreateComment = Schema.Struct({
  body: RichText
})
export type CreateComment = typeof CreateComment.Type

export const UpdateComment = Schema.Struct({
  body: RichText
})
export type UpdateComment = typeof UpdateComment.Type

export class CommentsApi extends HttpApiGroup.make("comments")
  .add(
    HttpApiEndpoint.get("list", "/tasks/:taskId/comments", {
      params: { taskId: TaskId },
      success: Schema.Array(Comment),
      error: NotFound
    }),
    HttpApiEndpoint.post("create", "/tasks/:taskId/comments", {
      params: { taskId: TaskId },
      payload: CreateComment,
      success: Comment,
      error: [NotFound, Forbidden, ValidationError]
    }),
    HttpApiEndpoint.patch("update", "/comments/:commentId", {
      params: { commentId: CommentId },
      payload: UpdateComment,
      success: Comment,
      error: [NotFound, Forbidden, ValidationError]
    }),
    HttpApiEndpoint.delete("delete", "/comments/:commentId", {
      params: { commentId: CommentId },
      error: [NotFound, Forbidden]
    })
  )
  .middleware(Authentication) {}
