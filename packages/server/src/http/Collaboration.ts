import { TasukiApi } from "@tasuki/domain/Api"
import { Effect } from "effect"
import { HttpApiBuilder } from "effect/http-api"
import { Attachments } from "../services/Attachments.ts"
import { Comments } from "../services/Comments.ts"
import { Notifications } from "../services/Notifications.ts"

export const CommentsHandlers = HttpApiBuilder.group(
  TasukiApi,
  "comments",
  Effect.fn(function* (handlers) {
    const comments = yield* Comments
    return handlers.handleAll({
      list: ({ params }) => comments.list(params.taskId),
      create: ({ params, payload }) => comments.create(params.taskId, payload),
      update: ({ params, payload }) => comments.update(params.commentId, payload),
      delete: ({ params }) => comments.delete(params.commentId)
    })
  })
)

export const AttachmentsHandlers = HttpApiBuilder.group(
  TasukiApi,
  "attachments",
  Effect.fn(function* (handlers) {
    const attachments = yield* Attachments
    return handlers.handleAll({
      list: ({ params }) => attachments.list(params.taskId),
      requestUpload: ({ params, payload }) => attachments.requestUpload(params.taskId, payload),
      confirm: ({ params }) => attachments.confirm(params.attachmentId),
      download: ({ params, query }) =>
        attachments.download(params.attachmentId, { inline: query.inline === "true" }),
      delete: ({ params }) => attachments.delete(params.attachmentId)
    })
  })
)

export const NotificationsHandlers = HttpApiBuilder.group(
  TasukiApi,
  "notifications",
  Effect.fn(function* (handlers) {
    const notifications = yield* Notifications
    return handlers.handleAll({
      list: ({ query }) =>
        notifications.list({
          unreadOnly: query.unreadOnly === "true",
          ...(query.limit !== undefined ? { limit: query.limit } : {})
        }),
      unreadCount: () => notifications.unreadCount(),
      markRead: ({ params }) => notifications.markRead(params.notificationId),
      markAllRead: () => notifications.markAllRead()
    })
  })
)

export const CollaborationHandlers = [
  CommentsHandlers,
  AttachmentsHandlers,
  NotificationsHandlers
] as const
