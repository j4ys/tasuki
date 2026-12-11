import { CurrentUser, type UserId } from "@tasuki/domain/Auth"
import type { BoardVisibility } from "@tasuki/domain/Boards"
import { Forbidden, NotFound } from "@tasuki/domain/Errors"
import type { BoardId, OrgId, RoleId } from "@tasuki/domain/Ids"
import {
  type BoardPermission,
  BoardPermissions,
  type OrgPermission,
  OrgPermissions
} from "@tasuki/domain/Permissions"
import { RoleRef, SystemRoleIds } from "@tasuki/domain/Roles"
import { Context, Effect, Layer } from "effect"
import { SqlClient } from "effect/sql"

/** The current user's membership in an org and what it allows. */
export interface OrgAccess {
  readonly orgId: OrgId
  readonly userId: UserId
  readonly role: RoleRef
  readonly permissions: ReadonlySet<OrgPermission>
}

const orgPermissionSet: ReadonlySet<string> = new Set(OrgPermissions)
const boardPermissionSet: ReadonlySet<string> = new Set(BoardPermissions)

/**
 * Effective org permissions for a role. Owner and Admin get the whole catalog
 * (Admin minus `org:delete`) regardless of what is stored, so adding a
 * permission never needs a data migration for them.
 */
export const effectiveOrgPermissions = (
  roleId: RoleId,
  stored: ReadonlyArray<string>
): ReadonlySet<OrgPermission> => {
  if (roleId === SystemRoleIds.owner) return new Set(OrgPermissions)
  if (roleId === SystemRoleIds.admin) {
    return new Set(OrgPermissions.filter((p) => p !== "org:delete"))
  }
  return new Set(stored.filter((p): p is OrgPermission => orgPermissionSet.has(p)))
}

/** Effective board permissions for a role. Board Admin always gets the whole board catalog. */
export const effectiveBoardPermissions = (
  roleId: RoleId,
  stored: ReadonlyArray<string>
): ReadonlySet<BoardPermission> => {
  if (roleId === SystemRoleIds.boardAdmin) return new Set(BoardPermissions)
  return new Set(stored.filter((p): p is BoardPermission => boardPermissionSet.has(p)))
}

const isOrgAdminRole = (roleId: RoleId) =>
  roleId === SystemRoleIds.owner || roleId === SystemRoleIds.admin

/** Owner and Admin, the roles that can manage other admins. */
export const isOrgAdmin = (access: OrgAccess): boolean => isOrgAdminRole(access.role.id)

// ---------------------------------------------------------------------------
// Board access
// ---------------------------------------------------------------------------

/** A role as loaded for resolution: its id, name and stored permissions. */
export interface StoredRole {
  readonly id: RoleId
  readonly name: string
  readonly permissions: ReadonlyArray<string>
}

/** Everything the resolver steps need to decide a user's access to one board. */
export interface BoardFacts {
  readonly visibility: BoardVisibility
  readonly archived: boolean
  /** The user's org role. Facts only exist for org members. */
  readonly orgRoleId: RoleId
  /** The user's board membership, if any. */
  readonly membership: StoredRole | null
  readonly defaultRole: StoredRole
}

/** How access was granted: which resolver step decided. */
export type BoardAccessVia = "org_admin" | "membership" | "default_role"

export interface BoardDecision {
  readonly via: BoardAccessVia
  /** The board role that applies; null for org owners and admins. */
  readonly role: RoleRef | null
  readonly permissions: ReadonlySet<BoardPermission>
}

/** One resolver step: decides, or returns null to let the next step try. */
export type BoardResolver = (facts: BoardFacts) => BoardDecision | null

const fromRole = (via: BoardAccessVia, role: StoredRole): BoardDecision => ({
  via,
  role: new RoleRef({ id: role.id, name: role.name }),
  permissions: effectiveBoardPermissions(role.id, role.permissions)
})

/**
 * The v1 resolver steps, in order. Per-user overrides (post-v1) become a step
 * before `boardMembership`, with their rows added to `BoardFacts`.
 */
export const boardResolvers: ReadonlyArray<BoardResolver> = [
  // Org owners and admins can do everything on every board in the org.
  (facts) =>
    isOrgAdminRole(facts.orgRoleId)
      ? { via: "org_admin", role: null, permissions: new Set(BoardPermissions) }
      : null,
  // Board members get their board role.
  (facts) => (facts.membership ? fromRole("membership", facts.membership) : null),
  // Org-visible boards give everyone else in the org the board's default role.
  (facts) => (facts.visibility === "org" ? fromRole("default_role", facts.defaultRole) : null)
]

/** What an archived board still allows: looking at it, and restoring it. */
const archivedPermissions: ReadonlySet<BoardPermission> = new Set(["board:view", "board:archive"])

/**
 * Runs the resolver steps; the first decision wins. Returns null when the user
 * can't see the board at all (no step decided, or the decision lacks
 * `board:view`).
 */
export const resolveBoardAccess = (facts: BoardFacts): BoardDecision | null => {
  for (const resolve of boardResolvers) {
    const decision = resolve(facts)
    if (decision === null) continue
    if (!decision.permissions.has("board:view")) return null
    if (!facts.archived) return decision
    return {
      ...decision,
      permissions: new Set([...decision.permissions].filter((p) => archivedPermissions.has(p)))
    }
  }
  return null
}

/** A board row with the facts for one user, as selected by `selectBoards`. */
export interface BoardRow {
  readonly id: BoardId
  readonly orgId: OrgId
  readonly name: string
  readonly key: string
  readonly description: string
  readonly visibility: BoardVisibility
  readonly createdAt: Date
  readonly archivedAt: Date | null
  readonly defaultRoleId: RoleId
  readonly defaultRoleName: string
  readonly defaultRolePermissions: Array<string>
  readonly orgRoleId: RoleId
  readonly memberRoleId: RoleId | null
  readonly memberRoleName: string | null
  readonly memberRolePermissions: Array<string> | null
}

export const boardFacts = (row: BoardRow): BoardFacts => ({
  visibility: row.visibility,
  archived: row.archivedAt !== null,
  orgRoleId: row.orgRoleId,
  membership:
    row.memberRoleId === null
      ? null
      : {
          id: row.memberRoleId,
          name: row.memberRoleName ?? "",
          permissions: row.memberRolePermissions ?? []
        },
  defaultRole: {
    id: row.defaultRoleId,
    name: row.defaultRoleName,
    permissions: row.defaultRolePermissions
  }
})

/**
 * Boards in live orgs the user belongs to, with the facts for that user.
 * Append a WHERE clause. `visibleTo` narrows it to boards the user may see,
 * so lists never fetch hidden boards.
 */
export const selectBoards = (sql: SqlClient.SqlClient, userId: UserId) => sql`
  SELECT b.id, b.org_id, b.name, b.key, b.description, b.visibility,
         b.created_at, b.archived_at,
         dr.id AS default_role_id, dr.name AS default_role_name,
         dr.permissions AS default_role_permissions,
         om.role_id AS org_role_id,
         mr.id AS member_role_id, mr.name AS member_role_name,
         mr.permissions AS member_role_permissions
  FROM boards b
  JOIN organizations o ON o.id = b.org_id AND o.deleted_at IS NULL
  JOIN org_members om ON om.org_id = b.org_id AND om.user_id = ${userId}
  JOIN roles dr ON dr.id = b.default_role_id
  LEFT JOIN board_members bm ON bm.board_id = b.id AND bm.user_id = ${userId}
  LEFT JOIN roles mr ON mr.id = bm.role_id
`

/** SQL condition matching `resolveBoardAccess`'s steps, for use after `selectBoards`. */
export const visibleTo = (sql: SqlClient.SqlClient) => sql`(
  om.role_id IN (${SystemRoleIds.owner}, ${SystemRoleIds.admin})
  OR bm.user_id IS NOT NULL
  OR b.visibility = 'org'
)`

/** The current user's access to a board and what it allows. */
export interface BoardAccess extends BoardDecision {
  readonly boardId: BoardId
  readonly orgId: OrgId
  readonly userId: UserId
  readonly board: BoardRow
}

const boardNotFound = () => new NotFound({ message: "Board not found" })

export class Authz extends Context.Service<
  Authz,
  {
    /** The current user's access to an org. Fails with NotFound if they aren't a member. */
    readonly orgAccess: (orgId: OrgId) => Effect.Effect<OrgAccess, NotFound, CurrentUser>
    /** Like `orgAccess`, and also requires a permission. */
    readonly requireOrg: (
      orgId: OrgId,
      permission: OrgPermission
    ) => Effect.Effect<OrgAccess, NotFound | Forbidden, CurrentUser>
    /**
     * The current user's access to a board. Fails with NotFound if they can't
     * see it, so a private board's existence isn't revealed.
     */
    readonly boardAccess: (boardId: BoardId) => Effect.Effect<BoardAccess, NotFound, CurrentUser>
    /** Like `boardAccess`, for any user; e.g. to check that an assignee can see the board. */
    readonly boardAccessFor: (
      boardId: BoardId,
      userId: UserId
    ) => Effect.Effect<BoardAccess, NotFound>
    /** Like `boardAccess`, and also requires a permission. */
    readonly requireBoard: (
      boardId: BoardId,
      permission: BoardPermission
    ) => Effect.Effect<BoardAccess, NotFound | Forbidden, CurrentUser>
  }
>()("tasuki/server/Authz") {
  static readonly layer = Layer.effect(
    Authz,
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient

      const orgAccess = Effect.fn("Authz.orgAccess")(function* (orgId: OrgId) {
        const user = yield* CurrentUser
        const rows = yield* sql<{
          roleId: RoleId
          roleName: string
          permissions: Array<string>
        }>`
          SELECT r.id AS role_id, r.name AS role_name, r.permissions
          FROM org_members m
          JOIN organizations o ON o.id = m.org_id AND o.deleted_at IS NULL
          JOIN roles r ON r.id = m.role_id
          WHERE m.org_id = ${orgId} AND m.user_id = ${user.id}
        `.pipe(Effect.orDie)
        const row = rows[0]
        if (!row) return yield* new NotFound({ message: "Organization not found" })
        return {
          orgId,
          userId: user.id,
          role: new RoleRef({ id: row.roleId, name: row.roleName }),
          permissions: effectiveOrgPermissions(row.roleId, row.permissions)
        } satisfies OrgAccess
      })

      const requireOrg = Effect.fn("Authz.requireOrg")(function* (
        orgId: OrgId,
        permission: OrgPermission
      ) {
        const access = yield* orgAccess(orgId)
        if (!access.permissions.has(permission)) {
          return yield* new Forbidden({ message: `Missing permission: ${permission}` })
        }
        return access
      })

      const boardAccessFor = Effect.fn("Authz.boardAccessFor")(function* (
        boardId: BoardId,
        userId: UserId
      ) {
        const [row] = yield* sql<BoardRow>`
          ${selectBoards(sql, userId)}
          WHERE b.id = ${boardId}
        `.pipe(Effect.orDie)
        if (!row) return yield* boardNotFound()
        const decision = resolveBoardAccess(boardFacts(row))
        if (!decision) return yield* boardNotFound()
        return { ...decision, boardId, orgId: row.orgId, userId, board: row } satisfies BoardAccess
      })

      const boardAccess = Effect.fn("Authz.boardAccess")(function* (boardId: BoardId) {
        const user = yield* CurrentUser
        return yield* boardAccessFor(boardId, user.id)
      })

      const requireBoard = Effect.fn("Authz.requireBoard")(function* (
        boardId: BoardId,
        permission: BoardPermission
      ) {
        const access = yield* boardAccess(boardId)
        if (!access.permissions.has(permission)) {
          return yield* new Forbidden({
            message:
              access.board.archivedAt !== null
                ? "This board is archived. Restore it first."
                : `Missing permission: ${permission}`
          })
        }
        return access
      })

      return Authz.of({ orgAccess, requireOrg, boardAccess, boardAccessFor, requireBoard })
    })
  )
}
