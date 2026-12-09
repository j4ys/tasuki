import type { UserId } from "@tasuki/domain/Auth"
import type { OrgId } from "@tasuki/domain/Ids"
import { Context, Effect, Layer } from "effect"
import { SqlClient } from "effect/sql"

export interface ActivityEntry {
  readonly orgId: OrgId
  readonly boardId?: string | null
  readonly actorId: UserId | null
  /** e.g. "org", "member", "invitation" */
  readonly entityType: string
  readonly entityId: string
  /** e.g. "org.created", "member.role_changed" */
  readonly action: string
  /** Changed fields as `{ field: { from, to } }`, or any context worth keeping. */
  readonly diff?: Record<string, unknown>
}

/**
 * Writes the activity log. Call it inside the same `sql.withTransaction` as
 * the change it records, so the two are committed (or rolled back) together.
 */
export class Audit extends Context.Service<
  Audit,
  {
    readonly log: (entry: ActivityEntry) => Effect.Effect<void>
  }
>()("tasuki/server/Audit") {
  static readonly layer = Layer.effect(
    Audit,
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient
      const log = Effect.fn("Audit.log")(function* (entry: ActivityEntry) {
        yield* sql`
          INSERT INTO activity_log
            (org_id, board_id, actor_id, entity_type, entity_id, action, diff)
          VALUES (
            ${entry.orgId}, ${entry.boardId ?? null}, ${entry.actorId}, ${entry.entityType},
            ${entry.entityId}, ${entry.action}, ${JSON.stringify(entry.diff ?? {})}::jsonb
          )
        `.pipe(Effect.orDie)
      })
      return Audit.of({ log })
    })
  )
}

/** `{ field: { from, to } }` for each field whose value changed. */
export const diffFields = <T extends Record<string, unknown>>(
  before: T,
  after: { readonly [K in keyof T]?: T[K] | undefined }
): Record<string, { from: unknown; to: unknown }> => {
  const diff: Record<string, { from: unknown; to: unknown }> = {}
  for (const [key, to] of Object.entries(after)) {
    if (to !== undefined && to !== before[key]) diff[key] = { from: before[key], to }
  }
  return diff
}
