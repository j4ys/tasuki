import { type CurrentUser, User, type UserId } from "@tasuki/domain/Auth"
import { Conflict, Forbidden, NotFound } from "@tasuki/domain/Errors"
import type { OrgId, RoleId } from "@tasuki/domain/Ids"
import { Member } from "@tasuki/domain/Members"
import { RoleRef, SystemRoleIds } from "@tasuki/domain/Roles"
import { Context, Effect, Layer, Option } from "effect"
import { SqlClient } from "effect/sql"
import { Audit } from "./Audit.ts"
import { Authz, isOrgAdmin } from "./Authz.ts"
import { Roles } from "./Roles.ts"

interface MemberRow {
  readonly userId: UserId
  readonly email: string
  readonly name: string
  readonly image: string | null
  readonly roleId: RoleId
  readonly roleName: string
  readonly joinedAt: Date
}

const toMember = (row: MemberRow) =>
  new Member({
    user: new User({ id: row.userId, email: row.email, name: row.name, image: row.image }),
    role: new RoleRef({ id: row.roleId, name: row.roleName }),
    joinedAt: row.joinedAt
  })

export class Members extends Context.Service<
  Members,
  {
    readonly list: (orgId: OrgId) => Effect.Effect<ReadonlyArray<Member>, NotFound, CurrentUser>
    readonly changeRole: (
      orgId: OrgId,
      userId: UserId,
      roleId: RoleId
    ) => Effect.Effect<Member, NotFound | Forbidden | Conflict, CurrentUser>
  }
>()("tasuki/server/Members") {
  static readonly layer = Layer.effect(
    Members,
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient
      const authz = yield* Authz
      const roles = yield* Roles
      const audit = yield* Audit

      const query = (orgId: OrgId, userId?: UserId) =>
        sql<MemberRow>`
          SELECT u.id AS user_id, u.email, u.name, u.image,
                 r.id AS role_id, r.name AS role_name, m.joined_at
          FROM org_members m
          JOIN users u ON u.id = m.user_id
          JOIN roles r ON r.id = m.role_id
          WHERE m.org_id = ${orgId}
          ${userId === undefined ? sql`` : sql`AND m.user_id = ${userId}`}
          ORDER BY r.is_system DESC, r.position, lower(u.name), u.id
        `.pipe(Effect.orDie)

      const list = Effect.fn("Members.list")(function* (orgId: OrgId) {
        yield* authz.orgAccess(orgId)
        const rows = yield* query(orgId)
        return rows.map(toMember)
      })

      const changeRole = Effect.fn("Members.changeRole")(function* (
        orgId: OrgId,
        userId: UserId,
        roleId: RoleId
      ) {
        const access = yield* authz.requireOrg(orgId, "org:manage_members")
        const [target] = yield* query(orgId, userId)
        if (!target) return yield* new NotFound({ message: "Member not found" })

        const role = yield* roles.find(orgId, roleId, "org")
        if (Option.isNone(role)) return yield* new NotFound({ message: "Role not found" })
        if (target.roleId === roleId) return toMember(target)

        if (target.roleId === SystemRoleIds.owner) {
          return yield* new Conflict({
            message: "The owner's role can't be changed. Transfer ownership first."
          })
        }
        if (roleId === SystemRoleIds.owner) {
          return yield* new Conflict({ message: "Use ownership transfer to make someone owner." })
        }
        // Only owners and admins may grant or take away admin rights.
        const touchesAdmin = target.roleId === SystemRoleIds.admin || roleId === SystemRoleIds.admin
        if (touchesAdmin && !isOrgAdmin(access)) {
          return yield* new Forbidden({ message: "Only owners and admins can manage admins." })
        }

        yield* sql
          .withTransaction(
            Effect.gen(function* () {
              yield* sql`
                UPDATE org_members SET role_id = ${roleId}
                WHERE org_id = ${orgId} AND user_id = ${userId}
              `
              yield* audit.log({
                orgId,
                actorId: access.userId,
                entityType: "member",
                entityId: userId,
                action: "member.role_changed",
                diff: { role: { from: target.roleName, to: role.value.name } }
              })
            })
          )
          .pipe(Effect.orDie)

        const [updated] = yield* query(orgId, userId)
        if (!updated) return yield* Effect.die("member disappeared")
        return toMember(updated)
      })

      return Members.of({ list, changeRole })
    })
  )
}
