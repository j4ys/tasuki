import { Schema } from "effect"
import { HttpApiEndpoint, HttpApiGroup } from "effect/http-api"
import { Authentication, User } from "./Auth.ts"
import { NotFound } from "./Errors.ts"
import { NotificationId, OrgId } from "./Ids.ts"

export const NotificationKinds = [
  "mention",
  "comment",
  "assigned",
  "board_added",
  "invited"
] as const
export const NotificationKind = Schema.Literals(NotificationKinds)
export type NotificationKind = typeof NotificationKind.Type

/** Structured context so the web app can render a notification and link to its target. */
export const NotificationPayload = Schema.Struct({
  orgSlug: Schema.optional(Schema.String),
  orgName: Schema.optional(Schema.String),
  boardKey: Schema.optional(Schema.String),
  boardName: Schema.optional(Schema.String),
  taskKey: Schema.optional(Schema.String),
  taskTitle: Schema.optional(Schema.String),
  commentId: Schema.optional(Schema.String),
  roleName: Schema.optional(Schema.String)
})
export type NotificationPayload = typeof NotificationPayload.Type

export class Notification extends Schema.Class<Notification>("Notification")({
  id: NotificationId,
  orgId: OrgId,
  kind: NotificationKind,
  entityType: Schema.String,
  entityId: Schema.String,
  actor: Schema.NullOr(User),
  payload: NotificationPayload,
  readAt: Schema.NullOr(Schema.Date),
  createdAt: Schema.Date
}) {}

export class UnreadCount extends Schema.Class<UnreadCount>("UnreadCount")({
  count: Schema.Int
}) {}

export class NotificationsApi extends HttpApiGroup.make("notifications")
  .add(
    HttpApiEndpoint.get("list", "/me/notifications", {
      query: {
        unreadOnly: Schema.optional(Schema.Literals(["true", "false"])),
        limit: Schema.optional(Schema.NumberFromString.check(Schema.isInt()))
      },
      success: Schema.Array(Notification)
    }),
    HttpApiEndpoint.get("unreadCount", "/me/notifications/unread-count", {
      success: UnreadCount
    }),
    HttpApiEndpoint.post("markRead", "/me/notifications/:notificationId/read", {
      params: { notificationId: NotificationId },
      success: Notification,
      error: NotFound
    }),
    HttpApiEndpoint.post("markAllRead", "/me/notifications/read-all")
  )
  .middleware(Authentication) {}
