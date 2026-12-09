import type { CurrentUser } from "@tasuki/domain/Auth"
import type { NotFound } from "@tasuki/domain/Errors"
import type { OrgId, RoleId } from "@tasuki/domain/Ids"
import type { Permission } from "@tasuki/domain/Permissions"
import { Role, type RoleScope } from "@tasuki/domain/Roles"
import { Context, Effect, Layer, Option } from "effect"
import { SqlClient } from "effect/sql"
import { Authz } from "./Authz.ts"

interface RoleRow {
  readonly id: RoleId
  readonly scope: RoleScope
  readonly name: string
  readonly description: string
  readonly permissions: Array<Permission>
  readonly isSystem: boolean
}

export class Roles extends Context.Service<
  Roles,
  {
    /** System roles plus the org's custom roles, optionally for one scope. */
    readonly list: (
      orgId: OrgId,
      scope?: RoleScope
    ) => Effect.Effect<ReadonlyArray<Role>, NotFound, CurrentUser>
    /** A role usable in this org (system or the org's own) with the given scope. */
    readonly find: (
      orgId: OrgId,
      roleId: RoleId,
      scope: RoleScope
    ) => Effect.Effect<Option.Option<Role>>
  }
>()("tasuki/server/Roles") {
  static readonly layer = Layer.effect(
    Roles,
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient
      const authz = yield* Authz

      const list = Effect.fn("Roles.list")(function* (orgId: OrgId, scope?: RoleScope) {
        yield* authz.orgAccess(orgId)
        const rows = yield* sql<RoleRow>`
          SELECT id, scope, name, description, permissions, is_system
          FROM roles
          WHERE (org_id IS NULL OR org_id = ${orgId})
          ${scope === undefined ? sql`` : sql`AND scope = ${scope}`}
          ORDER BY scope DESC, is_system DESC, position, lower(name)
        `.pipe(Effect.orDie)
        return rows.map((row) => new Role(row))
      })

      const find = Effect.fn("Roles.find")(function* (
        orgId: OrgId,
        roleId: RoleId,
        scope: RoleScope
      ) {
        const [row] = yield* sql<RoleRow>`
          SELECT id, scope, name, description, permissions, is_system
          FROM roles
          WHERE id = ${roleId} AND scope = ${scope} AND (org_id IS NULL OR org_id = ${orgId})
        `.pipe(Effect.orDie)
        return Option.map(Option.fromNullishOr(row), (row) => new Role(row))
      })

      return Roles.of({ list, find })
    })
  )
}
