import { type CurrentUser, User, type UserId } from "@tasuki/domain/Auth"
import { type AddBoardMember, BoardMember } from "@tasuki/domain/Boards"
import { Conflict, type Forbidden, NotFound } from "@tasuki/domain/Errors"
import type { BoardId, OrgId, RoleId } from "@tasuki/domain/Ids"
import { RoleRef } from "@tasuki/domain/Roles"
import { Context, Effect, Layer, Option } from "effect"
import { SqlClient } from "effect/sql"
import { isUniqueViolation } from "../Database.ts"
import { Audit } from "./Audit.ts"
import { Authz } from "./Authz.ts"
import { Notifications } from "./Notifications.ts"
import { Roles } from "./Roles.ts"

interface BoardMemberRow {
  readonly userId: UserId
  readonly email: string
  readonly name: string
  readonly image: string | null
  readonly roleId: RoleId
  readonly roleName: string
  readonly addedAt: Date
}

const toBoardMember = (row: BoardMemberRow) =>
  new BoardMember({
    user: new User({ id: row.userId, email: row.email, name: row.name, image: row.image }),
    role: new RoleRef({ id: row.roleId, name: row.roleName }),
    addedAt: row.addedAt
  })

export class BoardMembers extends Context.Service<
  BoardMembers,
  {
    readonly list: (
      boardId: BoardId
    ) => Effect.Effect<ReadonlyArray<BoardMember>, NotFound, CurrentUser>
    /** Adds an org member to the board. */
    readonly add: (
      boardId: BoardId,
      input: AddBoardMember
    ) => Effect.Effect<BoardMember, NotFound | Forbidden | Conflict, CurrentUser>
    readonly changeRole: (
      boardId: BoardId,
      userId: UserId,
      roleId: RoleId
    ) => Effect.Effect<BoardMember, NotFound | Forbidden, CurrentUser>
    readonly remove: (
      boardId: BoardId,
      userId: UserId
    ) => Effect.Effect<void, NotFound | Forbidden, CurrentUser>
  }
>()("tasuki/server/BoardMembers") {
  static readonly layer = Layer.effect(
    BoardMembers,
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient
      const authz = yield* Authz
      const roles = yield* Roles
      const audit = yield* Audit
      const notifications = yield* Notifications

      const query = (boardId: BoardId, userId?: UserId) =>
        sql<BoardMemberRow>`
          SELECT u.id AS user_id, u.email, u.name, u.image,
                 r.id AS role_id, r.name AS role_name, m.added_at
          FROM board_members m
          JOIN users u ON u.id = m.user_id
          JOIN roles r ON r.id = m.role_id
          WHERE m.board_id = ${boardId}
          ${userId === undefined ? sql`` : sql`AND m.user_id = ${userId}`}
          ORDER BY r.is_system DESC, r.position, lower(u.name), u.id
        `.pipe(Effect.orDie)

      const findMember = (boardId: BoardId, userId: UserId) =>
        query(boardId, userId).pipe(
          Effect.flatMap(([row]) =>
            row ? Effect.succeed(row) : Effect.fail(new NotFound({ message: "Member not found" }))
          )
        )

      const findRole = (orgId: OrgId, roleId: RoleId) =>
        roles.find(orgId, roleId, "board").pipe(
          Effect.flatMap(
            Option.match({
              onNone: () => Effect.fail(new NotFound({ message: "Role not found" })),
              onSome: Effect.succeed
            })
          )
        )

      const list = Effect.fn("BoardMembers.list")(function* (boardId: BoardId) {
        // Anyone who can see the board (boardAccess guarantees board:view) sees its members.
        yield* authz.boardAccess(boardId)
        const rows = yield* query(boardId)
        return rows.map(toBoardMember)
      })

      const add = Effect.fn("BoardMembers.add")(function* (
        boardId: BoardId,
        input: AddBoardMember
      ) {
        const access = yield* authz.requireBoard(boardId, "board:manage_members")
        const role = yield* findRole(access.orgId, input.roleId)
        const [orgMember] = yield* sql`
          SELECT 1 FROM org_members WHERE org_id = ${access.orgId} AND user_id = ${input.userId}
        `.pipe(Effect.orDie)
        if (!orgMember) {
          return yield* new NotFound({
            message: "That person isn't a member of this organization."
          })
        }

        yield* sql
          .withTransaction(
            Effect.gen(function* () {
              yield* sql`
                INSERT INTO board_members (board_id, user_id, role_id)
                VALUES (${boardId}, ${input.userId}, ${role.id})
              `
              yield* audit.log({
                orgId: access.orgId,
                boardId,
                actorId: access.userId,
                entityType: "board_member",
                entityId: input.userId,
                action: "board_member.added",
                diff: { role: role.name }
              })
              const [ctx] = yield* sql<{ orgSlug: string; boardKey: string; boardName: string }>`
                SELECT o.slug AS org_slug, b.key AS board_key, b.name AS board_name
                FROM boards b JOIN organizations o ON o.id = b.org_id
                WHERE b.id = ${boardId}
              `
              if (ctx) {
                yield* notifications.notify([
                  {
                    userId: input.userId,
                    orgId: access.orgId,
                    kind: "board_added",
                    entityType: "board",
                    entityId: boardId,
                    actorId: access.userId,
                    payload: {
                      orgSlug: ctx.orgSlug,
                      boardKey: ctx.boardKey,
                      boardName: ctx.boardName,
                      roleName: role.name
                    }
                  }
                ])
              }
            })
          )
          .pipe(
            Effect.catchTag("SqlError", (error) =>
              isUniqueViolation(error)
                ? Effect.fail(new Conflict({ message: "Already a member of this board." }))
                : Effect.die(error)
            )
          )
        return toBoardMember(yield* findMember(boardId, input.userId).pipe(Effect.orDie))
      })

      const changeRole = Effect.fn("BoardMembers.changeRole")(function* (
        boardId: BoardId,
        userId: UserId,
        roleId: RoleId
      ) {
        const access = yield* authz.requireBoard(boardId, "board:manage_members")
        const target = yield* findMember(boardId, userId)
        const role = yield* findRole(access.orgId, roleId)
        if (target.roleId === role.id) return toBoardMember(target)

        yield* sql
          .withTransaction(
            Effect.gen(function* () {
              yield* sql`
                UPDATE board_members SET role_id = ${role.id}
                WHERE board_id = ${boardId} AND user_id = ${userId}
              `
              yield* audit.log({
                orgId: access.orgId,
                boardId,
                actorId: access.userId,
                entityType: "board_member",
                entityId: userId,
                action: "board_member.role_changed",
                diff: { role: { from: target.roleName, to: role.name } }
              })
            })
          )
          .pipe(Effect.orDie)
        return toBoardMember(yield* findMember(boardId, userId).pipe(Effect.orDie))
      })

      const remove = Effect.fn("BoardMembers.remove")(function* (boardId: BoardId, userId: UserId) {
        const access = yield* authz.requireBoard(boardId, "board:manage_members")
        const target = yield* findMember(boardId, userId)
        yield* sql
          .withTransaction(
            Effect.gen(function* () {
              yield* sql`
                DELETE FROM board_members WHERE board_id = ${boardId} AND user_id = ${userId}
              `
              yield* audit.log({
                orgId: access.orgId,
                boardId,
                actorId: access.userId,
                entityType: "board_member",
                entityId: userId,
                action: "board_member.removed",
                diff: { role: target.roleName }
              })
            })
          )
          .pipe(Effect.orDie)
      })

      return BoardMembers.of({ list, add, changeRole, remove })
    })
  )
}
