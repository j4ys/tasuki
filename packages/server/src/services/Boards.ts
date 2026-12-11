import type { CurrentUser } from "@tasuki/domain/Auth"
import { Board, type BoardStatus, type CreateBoard, type UpdateBoard } from "@tasuki/domain/Boards"
import { Conflict, type Forbidden, NotFound } from "@tasuki/domain/Errors"
import type { BoardId, OrgId, RoleId } from "@tasuki/domain/Ids"
import { RoleRef, SystemRoleIds } from "@tasuki/domain/Roles"
import { Context, Effect, Layer, Option } from "effect"
import { SqlClient } from "effect/sql"
import { isUniqueViolation } from "../Database.ts"
import { Audit, diffFields } from "./Audit.ts"
import {
  Authz,
  type BoardDecision,
  type BoardRow,
  boardFacts,
  resolveBoardAccess,
  selectBoards,
  visibleTo
} from "./Authz.ts"
import { Roles } from "./Roles.ts"
import { DefaultStatuses } from "./Statuses.ts"
import { DefaultTaskTypes } from "./TaskTypes.ts"

export const toBoard = (row: BoardRow, decision: BoardDecision) =>
  new Board({
    id: row.id,
    orgId: row.orgId,
    name: row.name,
    key: row.key,
    description: row.description,
    visibility: row.visibility,
    defaultRole: new RoleRef({ id: row.defaultRoleId, name: row.defaultRoleName }),
    permissions: [...decision.permissions],
    createdAt: row.createdAt,
    archivedAt: row.archivedAt
  })

const keyTaken = (key: string) =>
  new Conflict({
    message: `The key "${key}" is already used by a board in this organization, possibly an archived one. Choose another.`
  })

export class Boards extends Context.Service<
  Boards,
  {
    /** Boards in the org the current user can see, by name. Active ones unless asked otherwise. */
    readonly list: (
      orgId: OrgId,
      status?: BoardStatus
    ) => Effect.Effect<ReadonlyArray<Board>, NotFound, CurrentUser>
    /** Creates a board with the current user as its Board Admin. */
    readonly create: (
      orgId: OrgId,
      input: CreateBoard
    ) => Effect.Effect<Board, NotFound | Forbidden | Conflict, CurrentUser>
    readonly get: (boardId: BoardId) => Effect.Effect<Board, NotFound, CurrentUser>
    /** A board by its key (case-insensitive), archived or not. */
    readonly getByKey: (orgId: OrgId, key: string) => Effect.Effect<Board, NotFound, CurrentUser>
    readonly update: (
      boardId: BoardId,
      input: UpdateBoard
    ) => Effect.Effect<Board, NotFound | Forbidden, CurrentUser>
    readonly archive: (boardId: BoardId) => Effect.Effect<Board, NotFound | Forbidden, CurrentUser>
    readonly restore: (boardId: BoardId) => Effect.Effect<Board, NotFound | Forbidden, CurrentUser>
  }
>()("tasuki/server/Boards") {
  static readonly layer = Layer.effect(
    Boards,
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient
      const authz = yield* Authz
      const roles = yield* Roles
      const audit = yield* Audit

      /** The default role must be a board role usable in this org. */
      const checkDefaultRole = (orgId: OrgId, roleId: RoleId) =>
        roles.find(orgId, roleId, "board").pipe(
          Effect.flatMap(
            Option.match({
              onNone: () => Effect.fail(new NotFound({ message: "Role not found" })),
              onSome: Effect.succeed
            })
          )
        )

      const get = Effect.fn("Boards.get")(function* (boardId: BoardId) {
        const access = yield* authz.boardAccess(boardId)
        return toBoard(access.board, access)
      })

      const getByKey = Effect.fn("Boards.getByKey")(function* (orgId: OrgId, key: string) {
        const [row] = yield* sql<{ id: BoardId }>`
          SELECT id FROM boards WHERE org_id = ${orgId} AND key = ${key}
        `.pipe(Effect.orDie)
        if (!row) return yield* new NotFound({ message: "Board not found" })
        // boardAccess hides boards the user can't see, so a key doesn't reveal private boards.
        return yield* get(row.id)
      })

      const list = Effect.fn("Boards.list")(function* (
        orgId: OrgId,
        status: BoardStatus = "active"
      ) {
        const access = yield* authz.orgAccess(orgId)
        const rows = yield* sql<BoardRow>`
          ${selectBoards(sql, access.userId)}
          WHERE b.org_id = ${orgId} AND ${visibleTo(sql)}
            AND ${status === "active" ? sql`b.archived_at IS NULL` : sql`b.archived_at IS NOT NULL`}
          ORDER BY lower(b.name), b.id
        `.pipe(Effect.orDie)
        return rows.flatMap((row) => {
          const decision = resolveBoardAccess(boardFacts(row))
          return decision ? [toBoard(row, decision)] : []
        })
      })

      const create = Effect.fn("Boards.create")(function* (orgId: OrgId, input: CreateBoard) {
        const access = yield* authz.requireOrg(orgId, "board:create")
        const defaultRole = yield* checkDefaultRole(
          orgId,
          input.defaultRoleId ?? SystemRoleIds.viewer
        )
        const boardId = yield* sql
          .withTransaction(
            Effect.gen(function* () {
              const [board] = yield* sql<{ id: BoardId }>`
                INSERT INTO boards (org_id, name, key, description, visibility, default_role_id, created_by)
                VALUES (${orgId}, ${input.name}, ${input.key}, ${input.description ?? ""},
                        ${input.visibility ?? "private"}, ${defaultRole.id}, ${access.userId})
                RETURNING id
              `
              if (!board) return yield* Effect.die("INSERT returned no row")
              yield* sql`
                INSERT INTO board_members (board_id, user_id, role_id)
                VALUES (${board.id}, ${access.userId}, ${SystemRoleIds.boardAdmin})
              `
              for (const [index, type] of DefaultTaskTypes.entries()) {
                yield* sql`
                  INSERT INTO task_types (board_id, name, level, icon, color, position)
                  VALUES (${board.id}, ${type.name}, ${type.level}, ${type.icon}, ${type.color}, ${index + 1})
                `
              }
              // Every neighbouring pair allowed, as on boards that existed before (0008).
              yield* sql`
                INSERT INTO task_type_children (parent_type_id, child_type_id)
                SELECT p.id, c.id
                FROM task_types p
                JOIN task_types c ON c.board_id = p.board_id
                  AND ((p.level = 'epic' AND c.level = 'standard')
                    OR (p.level = 'standard' AND c.level = 'subtask'))
                WHERE p.board_id = ${board.id}
              `
              for (const [index, status] of DefaultStatuses.entries()) {
                yield* sql`
                  INSERT INTO statuses (board_id, name, category, color, position)
                  VALUES (${board.id}, ${status.name}, ${status.category}, ${status.color}, ${index + 1})
                `
              }
              yield* audit.log({
                orgId,
                boardId: board.id,
                actorId: access.userId,
                entityType: "board",
                entityId: board.id,
                action: "board.created",
                diff: {
                  name: input.name,
                  key: input.key,
                  visibility: input.visibility ?? "private",
                  defaultRole: defaultRole.name
                }
              })
              return board.id
            })
          )
          .pipe(
            Effect.catchTag("SqlError", (error) =>
              isUniqueViolation(error) ? Effect.fail(keyTaken(input.key)) : Effect.die(error)
            )
          )
        return yield* get(boardId).pipe(Effect.orDie)
      })

      const update = Effect.fn("Boards.update")(function* (boardId: BoardId, input: UpdateBoard) {
        const access = yield* authz.requireBoard(boardId, "board:update")
        const before = access.board
        const defaultRole =
          input.defaultRoleId === undefined
            ? undefined
            : yield* checkDefaultRole(access.orgId, input.defaultRoleId)

        const diff = diffFields(
          {
            name: before.name,
            description: before.description,
            visibility: before.visibility,
            defaultRole: before.defaultRoleName
          },
          {
            name: input.name,
            description: input.description,
            visibility: input.visibility,
            defaultRole: defaultRole?.name
          }
        )
        if (Object.keys(diff).length > 0) {
          yield* sql
            .withTransaction(
              Effect.gen(function* () {
                yield* sql`
                  UPDATE boards SET
                    name = ${input.name ?? before.name},
                    description = ${input.description ?? before.description},
                    visibility = ${input.visibility ?? before.visibility},
                    default_role_id = ${defaultRole?.id ?? before.defaultRoleId},
                    updated_at = now()
                  WHERE id = ${boardId}
                `
                yield* audit.log({
                  orgId: access.orgId,
                  boardId,
                  actorId: access.userId,
                  entityType: "board",
                  entityId: boardId,
                  action: "board.updated",
                  diff
                })
              })
            )
            .pipe(Effect.orDie)
        }
        return yield* get(boardId).pipe(Effect.orDie)
      })

      const setArchived = (boardId: BoardId, archived: boolean) =>
        Effect.gen(function* () {
          const access = yield* authz.requireBoard(boardId, "board:archive")
          if ((access.board.archivedAt !== null) !== archived) {
            yield* sql
              .withTransaction(
                Effect.gen(function* () {
                  yield* sql`
                    UPDATE boards SET
                      archived_at = ${archived ? sql`now()` : null},
                      updated_at = now()
                    WHERE id = ${boardId}
                  `
                  yield* audit.log({
                    orgId: access.orgId,
                    boardId,
                    actorId: access.userId,
                    entityType: "board",
                    entityId: boardId,
                    action: archived ? "board.archived" : "board.restored"
                  })
                })
              )
              .pipe(Effect.orDie)
          }
          return yield* get(boardId).pipe(Effect.orDie)
        })

      const archive = Effect.fn("Boards.archive")((boardId: BoardId) => setArchived(boardId, true))
      const restore = Effect.fn("Boards.restore")((boardId: BoardId) => setArchived(boardId, false))

      return Boards.of({ list, create, get, getByKey, update, archive, restore })
    })
  )
}
