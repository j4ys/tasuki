import type { CurrentUser } from "@tasuki/domain/Auth"
import { Conflict, Forbidden, NotFound, ValidationError } from "@tasuki/domain/Errors"
import type { OrgId, RoleId } from "@tasuki/domain/Ids"
import { BoardPermissions, OrgPermissions, type Permission } from "@tasuki/domain/Permissions"
import {
  type CreateRole,
  Role,
  type RoleScope,
  SystemRoleIds,
  type UpdateRole
} from "@tasuki/domain/Roles"
import { Context, Effect, Layer, Option } from "effect"
import { SqlClient, type SqlError } from "effect/sql"
import { isUniqueViolation } from "../Database.ts"
import { Audit } from "./Audit.ts"
import { Authz, isOrgAdmin } from "./Authz.ts"

interface RoleRow {
  readonly id: RoleId
  readonly scope: RoleScope
  readonly name: string
  readonly description: string
  readonly permissions: Array<Permission>
  readonly isSystem: boolean
}

const scopePermissions: Record<RoleScope, ReadonlySet<string>> = {
  org: new Set(OrgPermissions),
  board: new Set(BoardPermissions)
}

/** Why a custom role's permissions aren't allowed, or null if they are. */
export const rolePermissionsProblem = (
  scope: RoleScope,
  permissions: ReadonlyArray<Permission>
): string | null => {
  const outside = permissions.filter((p) => !scopePermissions[scope].has(p))
  if (outside.length > 0) {
    return `These permissions don't apply to ${scope} roles: ${outside.join(", ")}`
  }
  if (scope === "org" && permissions.includes("org:delete")) {
    return "Only the owner can delete the organization, so custom roles can't include org:delete."
  }
  if (scope === "board" && !permissions.includes("board:view")) {
    return "Board roles must include board:view."
  }
  return null
}

const nameTaken = (name: string) =>
  new Conflict({ message: `There's already a role called "${name}".` })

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
    readonly create: (
      orgId: OrgId,
      input: CreateRole
    ) => Effect.Effect<Role, NotFound | Forbidden | Conflict | ValidationError, CurrentUser>
    readonly update: (
      orgId: OrgId,
      roleId: RoleId,
      input: UpdateRole
    ) => Effect.Effect<Role, NotFound | Forbidden | Conflict | ValidationError, CurrentUser>
    /** Deletes a custom role, moving whatever uses it to `replacementRoleId`. */
    readonly delete: (
      orgId: OrgId,
      roleId: RoleId,
      replacementRoleId?: RoleId
    ) => Effect.Effect<void, NotFound | Forbidden | Conflict, CurrentUser>
  }
>()("tasuki/server/Roles") {
  static readonly layer = Layer.effect(
    Roles,
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient
      const authz = yield* Authz
      const audit = yield* Audit

      const select = sql`SELECT id, scope, name, description, permissions, is_system FROM roles`

      const list = Effect.fn("Roles.list")(function* (orgId: OrgId, scope?: RoleScope) {
        yield* authz.orgAccess(orgId)
        const rows = yield* sql<RoleRow>`
          ${select}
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
          ${select}
          WHERE id = ${roleId} AND scope = ${scope} AND (org_id IS NULL OR org_id = ${orgId})
        `.pipe(Effect.orDie)
        return Option.map(Option.fromNullishOr(row), (row) => new Role(row))
      })

      /** A custom role of this org. System roles are NotFound for editing purposes. */
      const findCustom = (orgId: OrgId, roleId: RoleId) =>
        Effect.gen(function* () {
          const [row] = yield* sql<RoleRow>`
            ${select} WHERE id = ${roleId} AND (org_id IS NULL OR org_id = ${orgId})
          `.pipe(Effect.orDie)
          if (!row) return yield* new NotFound({ message: "Role not found" })
          if (row.isSystem) {
            return yield* new Forbidden({ message: "Built-in roles can't be changed." })
          }
          return row
        })

      /** Names are unique per scope, ignoring case, including the built-in names. */
      const checkName = (orgId: OrgId, scope: RoleScope, name: string, exceptId?: RoleId) =>
        Effect.gen(function* () {
          const [clash] = yield* sql`
            SELECT 1 FROM roles
            WHERE (org_id IS NULL OR org_id = ${orgId}) AND scope = ${scope}
              AND lower(name) = lower(${name})
              ${exceptId === undefined ? sql`` : sql`AND id <> ${exceptId}`}
          `.pipe(Effect.orDie)
          if (clash) return yield* nameTaken(name)
        })

      const checkPermissions = (scope: RoleScope, permissions: ReadonlyArray<Permission>) => {
        const problem = rolePermissionsProblem(scope, permissions)
        return problem === null
          ? Effect.void
          : Effect.fail(new ValidationError({ message: problem }))
      }

      const failIfNameTaken = (name: string) => (error: SqlError.SqlError) =>
        isUniqueViolation(error) ? Effect.fail(nameTaken(name)) : Effect.die(error)

      const create = Effect.fn("Roles.create")(function* (orgId: OrgId, input: CreateRole) {
        const access = yield* authz.requireOrg(orgId, "org:manage_roles")
        const permissions = [...new Set(input.permissions)]
        yield* checkPermissions(input.scope, permissions)
        yield* checkName(orgId, input.scope, input.name)

        const row = yield* sql
          .withTransaction(
            Effect.gen(function* () {
              const [row] = yield* sql<RoleRow>`
                INSERT INTO roles (org_id, scope, name, description, permissions, position)
                VALUES (${orgId}, ${input.scope}, ${input.name}, ${input.description ?? ""},
                        ${permissions}, 100)
                RETURNING id, scope, name, description, permissions, is_system
              `
              if (!row) return yield* Effect.die("INSERT returned no row")
              yield* audit.log({
                orgId,
                actorId: access.userId,
                entityType: "role",
                entityId: row.id,
                action: "role.created",
                diff: { scope: input.scope, name: input.name, permissions }
              })
              return row
            })
          )
          .pipe(Effect.catchTag("SqlError", failIfNameTaken(input.name)))
        return new Role(row)
      })

      const update = Effect.fn("Roles.update")(function* (
        orgId: OrgId,
        roleId: RoleId,
        input: UpdateRole
      ) {
        const access = yield* authz.requireOrg(orgId, "org:manage_roles")
        const before = yield* findCustom(orgId, roleId)
        const permissions =
          input.permissions === undefined ? undefined : [...new Set(input.permissions)]
        if (permissions !== undefined) yield* checkPermissions(before.scope, permissions)
        if (input.name !== undefined) yield* checkName(orgId, before.scope, input.name, roleId)

        const diff: Record<string, unknown> = {}
        if (input.name !== undefined && input.name !== before.name) {
          diff.name = { from: before.name, to: input.name }
        }
        if (input.description !== undefined && input.description !== before.description) {
          diff.description = { from: before.description, to: input.description }
        }
        if (permissions !== undefined) {
          const added = permissions.filter((p) => !before.permissions.includes(p))
          const removed = before.permissions.filter((p) => !permissions.includes(p))
          if (added.length > 0 || removed.length > 0) diff.permissions = { added, removed }
        }
        if (Object.keys(diff).length === 0) return new Role(before)

        const row = yield* sql
          .withTransaction(
            Effect.gen(function* () {
              const [row] = yield* sql<RoleRow>`
                UPDATE roles SET
                  name = ${input.name ?? before.name},
                  description = ${input.description ?? before.description},
                  permissions = ${permissions ?? before.permissions},
                  updated_at = now()
                WHERE id = ${roleId}
                RETURNING id, scope, name, description, permissions, is_system
              `
              if (!row) return yield* Effect.die("role disappeared")
              yield* audit.log({
                orgId,
                actorId: access.userId,
                entityType: "role",
                entityId: roleId,
                action: "role.updated",
                diff
              })
              return row
            })
          )
          .pipe(Effect.catchTag("SqlError", failIfNameTaken(input.name ?? before.name)))
        return new Role(row)
      })

      const deleteRole = Effect.fn("Roles.delete")(function* (
        orgId: OrgId,
        roleId: RoleId,
        replacementRoleId?: RoleId
      ) {
        const access = yield* authz.requireOrg(orgId, "org:manage_roles")
        const role = yield* findCustom(orgId, roleId)

        const replacement =
          replacementRoleId === undefined
            ? undefined
            : yield* find(orgId, replacementRoleId, role.scope).pipe(
                Effect.flatMap(
                  Option.match({
                    onNone: () =>
                      Effect.fail(new NotFound({ message: "Replacement role not found" })),
                    onSome: Effect.succeed
                  })
                )
              )
        if (replacement?.id === roleId) {
          return yield* new Conflict({ message: "Choose a different role to move people to." })
        }
        if (replacement?.id === SystemRoleIds.owner) {
          return yield* new Conflict({ message: "An organization has exactly one owner." })
        }
        if (replacement?.id === SystemRoleIds.admin && !isOrgAdmin(access)) {
          return yield* new Forbidden({ message: "Only owners and admins can grant Admin." })
        }

        yield* sql
          .withTransaction(
            Effect.gen(function* () {
              const grantFilter = sql`board_grants @> ${JSON.stringify([{ roleId }])}::jsonb`
              const [usage] = yield* sql<{
                orgMembers: number
                boardMembers: number
                boardDefaults: number
                invitations: number
              }>`
                SELECT
                  (SELECT count(*)::int FROM org_members
                   WHERE org_id = ${orgId} AND role_id = ${roleId}) AS org_members,
                  (SELECT count(*)::int FROM board_members bm JOIN boards b ON b.id = bm.board_id
                   WHERE b.org_id = ${orgId} AND bm.role_id = ${roleId}) AS board_members,
                  (SELECT count(*)::int FROM boards
                   WHERE org_id = ${orgId} AND default_role_id = ${roleId}) AS board_defaults,
                  -- Finished invitations count too: they reference the role.
                  (SELECT count(*)::int FROM invitations
                   WHERE org_id = ${orgId} AND (role_id = ${roleId}
                     OR (accepted_at IS NULL AND revoked_at IS NULL AND ${grantFilter}))
                  ) AS invitations
              `
              if (!usage) return yield* Effect.die("no usage row")
              const inUse =
                usage.orgMembers + usage.boardMembers + usage.boardDefaults + usage.invitations > 0
              if (inUse && !replacement) {
                return yield* new Conflict({
                  message: `"${role.name}" is in use. Choose a role to move its members, boards and invitations to.`
                })
              }

              if (replacement) {
                yield* sql`
                  UPDATE org_members SET role_id = ${replacement.id}
                  WHERE org_id = ${orgId} AND role_id = ${roleId}
                `
                yield* sql`
                  UPDATE board_members SET role_id = ${replacement.id}
                  WHERE role_id = ${roleId}
                    AND board_id IN (SELECT id FROM boards WHERE org_id = ${orgId})
                `
                yield* sql`
                  UPDATE boards SET default_role_id = ${replacement.id}
                  WHERE org_id = ${orgId} AND default_role_id = ${roleId}
                `
                yield* sql`
                  UPDATE invitations SET role_id = ${replacement.id}
                  WHERE org_id = ${orgId} AND role_id = ${roleId}
                `
                // Accepted and revoked invitations keep their grants as a record.
                yield* sql`
                  UPDATE invitations SET board_grants = (
                    SELECT jsonb_agg(
                      CASE WHEN g->>'roleId' = ${roleId}
                        THEN jsonb_set(g, '{roleId}', to_jsonb(${replacement.id}::text))
                        ELSE g END)
                    FROM jsonb_array_elements(board_grants) g
                  )
                  WHERE org_id = ${orgId} AND accepted_at IS NULL AND revoked_at IS NULL
                    AND ${grantFilter}
                `
              }

              yield* sql`DELETE FROM roles WHERE id = ${roleId}`
              yield* audit.log({
                orgId,
                actorId: access.userId,
                entityType: "role",
                entityId: roleId,
                action: "role.deleted",
                diff: {
                  name: role.name,
                  scope: role.scope,
                  ...(replacement ? { movedTo: replacement.name, moved: usage } : {})
                }
              })
            })
          )
          .pipe(Effect.catchTag("SqlError", Effect.die))
      })

      return Roles.of({ list, find, create, update, delete: deleteRole })
    })
  )
}
