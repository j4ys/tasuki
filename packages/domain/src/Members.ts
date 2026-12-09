import { Schema } from "effect"
import { HttpApiEndpoint, HttpApiGroup } from "effect/http-api"
import { Authentication, User, UserId } from "./Auth.ts"
import { Conflict, Forbidden, NotFound } from "./Errors.ts"
import { OrgId, RoleId } from "./Ids.ts"
import { RoleRef } from "./Roles.ts"

export class Member extends Schema.Class<Member>("Member")({
  user: User,
  role: RoleRef,
  joinedAt: Schema.Date
}) {}

export const ChangeMemberRole = Schema.Struct({
  roleId: RoleId
})
export type ChangeMemberRole = typeof ChangeMemberRole.Type

export class MembersApi extends HttpApiGroup.make("members")
  .add(
    HttpApiEndpoint.get("list", "/orgs/:orgId/members", {
      params: { orgId: OrgId },
      success: Schema.Array(Member),
      error: NotFound
    }),
    HttpApiEndpoint.patch("changeRole", "/orgs/:orgId/members/:userId", {
      params: { orgId: OrgId, userId: UserId },
      payload: ChangeMemberRole,
      success: Member,
      error: [NotFound, Forbidden, Conflict]
    })
  )
  .middleware(Authentication) {}
