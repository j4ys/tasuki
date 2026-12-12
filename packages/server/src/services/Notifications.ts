import { CurrentUser, User, type UserId } from "@tasuki/domain/Auth"
import { NotFound } from "@tasuki/domain/Errors"
import type { NotificationId, OrgId } from "@tasuki/domain/Ids"
import {
  Notification,
  type NotificationKind,
  type NotificationPayload,
  UnreadCount
} from "@tasuki/domain/Notifications"
import { Context, Effect, Layer } from "effect"
import { SqlClient } from "effect/sql"

export interface NotificationInput {
  readonly userId: UserId
  readonly orgId: OrgId
  readonly kind: NotificationKind
  readonly entityType: string
  readonly entityId: string
  readonly actorId: UserId | null
  readonly payload: NotificationPayload
}

interface NotificationRow {
  readonly id: NotificationId
  readonly orgId: OrgId
  readonly kind: NotificationKind
  readonly entityType: string
  readonly entityId: string
  readonly actorId: UserId | null
  readonly actorEmail: string | null
  readonly actorName: string | null
  readonly actorImage: string | null
  readonly payload: NotificationPayload
  readonly readAt: Date | null
  readonly createdAt: Date
}

const toNotification = (row: NotificationRow) =>
  new Notification({
    id: row.id,
    orgId: row.orgId,
    kind: row.kind,
    entityType: row.entityType,
    entityId: row.entityId,
    actor:
      row.actorId === null
        ? null
        : new User({
            id: row.actorId,
            email: row.actorEmail ?? "",
            name: row.actorName ?? "",
            image: row.actorImage
          }),
    payload: row.payload ?? {},
    readAt: row.readAt,
    createdAt: row.createdAt
  })

/**
 * In-app notifications. Call `notify` inside the same `sql.withTransaction` as
 * the action that triggers them so notifications commit or roll back together.
 */
export class Notifications extends Context.Service<
  Notifications,
  {
    readonly notify: (entries: ReadonlyArray<NotificationInput>) => Effect.Effect<void>
    readonly list: (options: {
      readonly unreadOnly?: boolean
      readonly limit?: number
    }) => Effect.Effect<ReadonlyArray<Notification>, never, CurrentUser>
    readonly unreadCount: () => Effect.Effect<UnreadCount, never, CurrentUser>
    readonly markRead: (
      notificationId: NotificationId
    ) => Effect.Effect<Notification, NotFound, CurrentUser>
    readonly markAllRead: () => Effect.Effect<void, never, CurrentUser>
  }
>()("tasuki/server/Notifications") {
  static readonly layer = Layer.effect(
    Notifications,
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient

      const notify = Effect.fn("Notifications.notify")(function* (
        entries: ReadonlyArray<NotificationInput>
      ) {
        const seen = new Set<string>()
        for (const entry of entries) {
          // Never notify someone about their own action.
          if (entry.actorId !== null && entry.userId === entry.actorId) continue
          const dedupeKey = `${entry.userId}:${entry.kind}:${entry.entityType}:${entry.entityId}`
          if (seen.has(dedupeKey)) continue
          seen.add(dedupeKey)
          yield* sql`
            INSERT INTO notifications
              (user_id, org_id, kind, entity_type, entity_id, actor_id, payload)
            VALUES (
              ${entry.userId}, ${entry.orgId}, ${entry.kind}, ${entry.entityType},
              ${entry.entityId}, ${entry.actorId}, ${JSON.stringify(entry.payload)}::jsonb
            )
          `.pipe(Effect.orDie)
        }
      })

      const selectNotification = sql`
        SELECT n.id, n.org_id, n.kind, n.entity_type, n.entity_id::text AS entity_id,
               n.actor_id, a.email AS actor_email, a.name AS actor_name, a.image AS actor_image,
               n.payload, n.read_at, n.created_at
        FROM notifications n
        LEFT JOIN users a ON a.id = n.actor_id
      `

      const list = Effect.fn("Notifications.list")(function* (options: {
        readonly unreadOnly?: boolean
        readonly limit?: number
      }) {
        const me = yield* CurrentUser
        const limit = Math.min(Math.max(options.limit ?? 50, 1), 100)
        const rows = yield* sql<NotificationRow>`
          ${selectNotification}
          WHERE n.user_id = ${me.id}
          ${options.unreadOnly ? sql`AND n.read_at IS NULL` : sql``}
          ORDER BY n.created_at DESC, n.id DESC
          LIMIT ${limit}
        `.pipe(Effect.orDie)
        return rows.map(toNotification)
      })

      const unreadCount = Effect.fn("Notifications.unreadCount")(function* () {
        const me = yield* CurrentUser
        const [row] = yield* sql<{ count: number }>`
          SELECT count(*)::int AS count FROM notifications
          WHERE user_id = ${me.id} AND read_at IS NULL
        `.pipe(Effect.orDie)
        return new UnreadCount({ count: row?.count ?? 0 })
      })

      const markRead = Effect.fn("Notifications.markRead")(function* (
        notificationId: NotificationId
      ) {
        const me = yield* CurrentUser
        const [updated] = yield* sql<{ id: NotificationId }>`
          UPDATE notifications
          SET read_at = COALESCE(read_at, now())
          WHERE id = ${notificationId} AND user_id = ${me.id}
          RETURNING id
        `.pipe(Effect.orDie)
        if (!updated) return yield* new NotFound({ message: "Notification not found" })
        const [row] = yield* sql<NotificationRow>`
          ${selectNotification} WHERE n.id = ${updated.id}
        `.pipe(Effect.orDie)
        if (!row) return yield* Effect.die("notification disappeared")
        return toNotification(row)
      })

      const markAllRead = Effect.fn("Notifications.markAllRead")(function* () {
        const me = yield* CurrentUser
        yield* sql`
          UPDATE notifications SET read_at = now()
          WHERE user_id = ${me.id} AND read_at IS NULL
        `.pipe(Effect.orDie)
      })

      return Notifications.of({ notify, list, unreadCount, markRead, markAllRead })
    })
  )
}
