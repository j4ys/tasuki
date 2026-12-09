import { Schema } from "effect"
import { HttpApiEndpoint, HttpApiGroup } from "effect/http-api"
import { Authentication } from "./Auth.ts"
import { NotFound } from "./Errors.ts"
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

export class RolesApi extends HttpApiGroup.make("roles")
  .add(
    HttpApiEndpoint.get("list", "/orgs/:orgId/roles", {
      params: { orgId: OrgId },
      query: { scope: Schema.optional(RoleScope) },
      success: Schema.Array(Role),
      error: NotFound
    })
  )
  .middleware(Authentication) {}
