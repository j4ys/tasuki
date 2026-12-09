import { CurrentUser, type UserId } from "@tasuki/domain/Auth"
import { Forbidden, NotFound } from "@tasuki/domain/Errors"
import type { OrgId, RoleId } from "@tasuki/domain/Ids"
import { type OrgPermission, OrgPermissions } from "@tasuki/domain/Permissions"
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

/** Owner and Admin, the roles that can manage other admins. */
export const isOrgAdmin = (access: OrgAccess): boolean =>
  access.role.id === SystemRoleIds.owner || access.role.id === SystemRoleIds.admin

/**
 * Org-scope authorization. Board-scope resolution (memberships, board default
 * roles, per-user overrides) is added in Phase 3.
 */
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

      return Authz.of({ orgAccess, requireOrg })
    })
  )
}
