import { CurrentUser, type UserId } from "@tasuki/domain/Auth"
import { Conflict, type Forbidden, NotFound } from "@tasuki/domain/Errors"
import type { OrgId, RoleId } from "@tasuki/domain/Ids"
import { type CreateOrg, MyOrg, type UpdateOrg } from "@tasuki/domain/Orgs"
import { RoleRef, SystemRoleIds } from "@tasuki/domain/Roles"
import { Context, Effect, Layer } from "effect"
import { SqlClient } from "effect/sql"
import { isUniqueViolation } from "../Database.ts"
import { Audit, diffFields } from "./Audit.ts"
import { Authz, effectiveOrgPermissions } from "./Authz.ts"

interface MyOrgRow {
  readonly id: OrgId
  readonly name: string
  readonly slug: string
  readonly createdAt: Date
  readonly roleId: RoleId
  readonly roleName: string
  readonly permissions: Array<string>
}

const toMyOrg = (row: MyOrgRow) =>
  new MyOrg({
    id: row.id,
    name: row.name,
    slug: row.slug,
    createdAt: row.createdAt,
    role: new RoleRef({ id: row.roleId, name: row.roleName }),
    permissions: [...effectiveOrgPermissions(row.roleId, row.permissions)]
  })

const slugTaken = (slug: string) =>
  new Conflict({ message: `The URL "${slug}" is already taken. Choose another one.` })

export class Orgs extends Context.Service<
  Orgs,
  {
    /** The orgs the current user belongs to, by name. */
    readonly list: Effect.Effect<ReadonlyArray<MyOrg>, never, CurrentUser>
    readonly get: (orgId: OrgId) => Effect.Effect<MyOrg, NotFound, CurrentUser>
    /** Creates an org with the current user as its owner. */
    readonly create: (input: CreateOrg) => Effect.Effect<MyOrg, Conflict, CurrentUser>
    readonly update: (
      orgId: OrgId,
      input: UpdateOrg
    ) => Effect.Effect<MyOrg, NotFound | Forbidden | Conflict, CurrentUser>
    /** Soft-deletes the org; its slug becomes available again. */
    readonly delete: (orgId: OrgId) => Effect.Effect<void, NotFound | Forbidden, CurrentUser>
    /** An org as seen by a given user; used after joining via an invitation. */
    readonly forUser: (orgId: OrgId, userId: UserId) => Effect.Effect<MyOrg, NotFound>
  }
>()("tasuki/server/Orgs") {
  static readonly layer = Layer.effect(
    Orgs,
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient
      const authz = yield* Authz
      const audit = yield* Audit

      const myOrgs = (userId: UserId, orgId?: OrgId) =>
        sql<MyOrgRow>`
          SELECT o.id, o.name, o.slug, o.created_at,
                 r.id AS role_id, r.name AS role_name, r.permissions
          FROM org_members m
          JOIN organizations o ON o.id = m.org_id AND o.deleted_at IS NULL
          JOIN roles r ON r.id = m.role_id
          WHERE m.user_id = ${userId}
          ${orgId === undefined ? sql`` : sql`AND o.id = ${orgId}`}
          ORDER BY lower(o.name), o.id
        `.pipe(Effect.orDie)

      const forUser = Effect.fn("Orgs.forUser")(function* (orgId: OrgId, userId: UserId) {
        const [row] = yield* myOrgs(userId, orgId)
        if (!row) return yield* new NotFound({ message: "Organization not found" })
        return toMyOrg(row)
      })

      const list = Effect.gen(function* () {
        const user = yield* CurrentUser
        const rows = yield* myOrgs(user.id)
        return rows.map(toMyOrg)
      }).pipe(Effect.withSpan("Orgs.list"))

      const get = Effect.fn("Orgs.get")(function* (orgId: OrgId) {
        const user = yield* CurrentUser
        return yield* forUser(orgId, user.id)
      })

      const create = Effect.fn("Orgs.create")(function* (input: CreateOrg) {
        const user = yield* CurrentUser
        const orgId = yield* sql
          .withTransaction(
            Effect.gen(function* () {
              const [org] = yield* sql<{ id: OrgId }>`
                INSERT INTO organizations (name, slug, created_by)
                VALUES (${input.name}, ${input.slug}, ${user.id})
                RETURNING id
              `
              if (!org) return yield* Effect.die("INSERT returned no row")
              yield* sql`
                INSERT INTO org_members (org_id, user_id, role_id)
                VALUES (${org.id}, ${user.id}, ${SystemRoleIds.owner})
              `
              yield* audit.log({
                orgId: org.id,
                actorId: user.id,
                entityType: "org",
                entityId: org.id,
                action: "org.created",
                diff: { name: input.name, slug: input.slug }
              })
              return org.id
            })
          )
          .pipe(
            Effect.catchTag("SqlError", (error) =>
              isUniqueViolation(error) ? Effect.fail(slugTaken(input.slug)) : Effect.die(error)
            )
          )
        return yield* forUser(orgId, user.id).pipe(Effect.orDie)
      })

      const update = Effect.fn("Orgs.update")(function* (orgId: OrgId, input: UpdateOrg) {
        const access = yield* authz.requireOrg(orgId, "org:update")
        yield* sql
          .withTransaction(
            Effect.gen(function* () {
              const [before] = yield* sql<{ name: string; slug: string }>`
                SELECT name, slug FROM organizations WHERE id = ${orgId} FOR UPDATE
              `
              if (!before) return yield* Effect.die("org disappeared")
              const diff = diffFields(before, input)
              if (Object.keys(diff).length === 0) return
              yield* sql`
                UPDATE organizations SET
                  name = ${input.name ?? before.name},
                  slug = ${input.slug ?? before.slug},
                  updated_at = now()
                WHERE id = ${orgId}
              `
              yield* audit.log({
                orgId,
                actorId: access.userId,
                entityType: "org",
                entityId: orgId,
                action: "org.updated",
                diff
              })
            })
          )
          .pipe(
            Effect.catchTag("SqlError", (error) =>
              isUniqueViolation(error) && input.slug !== undefined
                ? Effect.fail(slugTaken(input.slug))
                : Effect.die(error)
            )
          )
        return yield* forUser(orgId, access.userId).pipe(Effect.orDie)
      })

      const deleteOrg = Effect.fn("Orgs.delete")(function* (orgId: OrgId) {
        const access = yield* authz.requireOrg(orgId, "org:delete")
        yield* sql
          .withTransaction(
            Effect.gen(function* () {
              yield* sql`UPDATE organizations SET deleted_at = now() WHERE id = ${orgId}`
              // Outstanding invitation links stop working.
              yield* sql`
                UPDATE invitations SET revoked_at = now()
                WHERE org_id = ${orgId} AND accepted_at IS NULL AND revoked_at IS NULL
              `
              yield* audit.log({
                orgId,
                actorId: access.userId,
                entityType: "org",
                entityId: orgId,
                action: "org.deleted"
              })
            })
          )
          .pipe(Effect.orDie)
      })

      return Orgs.of({ list, get, create, update, delete: deleteOrg, forUser })
    })
  )
}
