import { Schema } from "effect"
import { HttpApiEndpoint, HttpApiGroup } from "effect/http-api"
import { Authentication } from "./Auth.ts"
import { Conflict, Forbidden, NotFound, ValidationError } from "./Errors.ts"
import { OrgId, RoleId } from "./Ids.ts"
import { Permission } from "./Permissions.ts"

export const RoleScope = Schema.Literals(["org", "board"])
export type RoleScope = typeof RoleScope.Type

/**
 * Built-in roles. They are shared by every organization, have fixed ids
 * (seeded by migration 0003_orgs), and can't be edited.
 */
export const SystemRoleIds = {
  owner: RoleId.make("00000000-0000-7000-8000-000000000001"),
  admin: RoleId.make("00000000-0000-7000-8000-000000000002"),
  member: RoleId.make("00000000-0000-7000-8000-000000000003"),
  boardAdmin: RoleId.make("00000000-0000-7000-8000-000000000011"),
  editor: RoleId.make("00000000-0000-7000-8000-000000000012"),
  commenter: RoleId.make("00000000-0000-7000-8000-000000000013"),
  viewer: RoleId.make("00000000-0000-7000-8000-000000000014")
} as const

/** A short reference to a role, embedded in members and invitations. */
export class RoleRef extends Schema.Class<RoleRef>("RoleRef")({
  id: RoleId,
  name: Schema.String
}) {}

export class Role extends Schema.Class<Role>("Role")({
  id: RoleId,
  scope: RoleScope,
  name: Schema.String,
  description: Schema.String,
  permissions: Schema.Array(Permission),
  isSystem: Schema.Boolean
}) {}

export const RoleName = Schema.String.check(
  Schema.isTrimmed({ message: "Remove leading and trailing spaces" }),
  Schema.isBetweenLength(1, 40, { message: "Must be 1 to 40 characters" })
)

export const RoleDescription = Schema.String.check(
  Schema.isMaxLength(200, { message: "Must be at most 200 characters" })
)

/**
 * A custom role. Its permissions must all belong to its scope; board roles
 * must include `board:view`, and org roles can't include `org:delete`, which
 * stays with the owner.
 */
export const CreateRole = Schema.Struct({
  scope: RoleScope,
  name: RoleName,
  description: Schema.optional(RoleDescription),
  permissions: Schema.Array(Permission)
})
export type CreateRole = typeof CreateRole.Type

/** The scope can't change: the role may already be assigned. */
export const UpdateRole = Schema.Struct({
  name: Schema.optional(RoleName),
  description: Schema.optional(RoleDescription),
  permissions: Schema.optional(Schema.Array(Permission))
})
export type UpdateRole = typeof UpdateRole.Type

export class RolesApi extends HttpApiGroup.make("roles")
  .add(
    HttpApiEndpoint.get("list", "/orgs/:orgId/roles", {
      params: { orgId: OrgId },
      query: { scope: Schema.optional(RoleScope) },
      success: Schema.Array(Role),
      error: NotFound
    }),
    HttpApiEndpoint.post("create", "/orgs/:orgId/roles", {
      params: { orgId: OrgId },
      payload: CreateRole,
      success: Role,
      error: [NotFound, Forbidden, Conflict, ValidationError]
    }),
    HttpApiEndpoint.patch("update", "/orgs/:orgId/roles/:roleId", {
      params: { orgId: OrgId, roleId: RoleId },
      payload: UpdateRole,
      success: Role,
      error: [NotFound, Forbidden, Conflict, ValidationError]
    }),
    /**
     * A role that is in use (by members, board members, board defaults or
     * pending invitations) can only be deleted by naming a role of the same
     * scope to move them to.
     */
    HttpApiEndpoint.delete("delete", "/orgs/:orgId/roles/:roleId", {
      params: { orgId: OrgId, roleId: RoleId },
      query: { replacementRoleId: Schema.optional(RoleId) },
      error: [NotFound, Forbidden, Conflict]
    })
  )
  .middleware(Authentication) {}
