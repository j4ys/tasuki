import { Schema } from "effect"
import { HttpApiEndpoint, HttpApiGroup } from "effect/http-api"
import { Authentication } from "./Auth.ts"
import { Conflict, Forbidden, NotFound } from "./Errors.ts"
import { OrgId } from "./Ids.ts"
import { OrgPermission } from "./Permissions.ts"
import { RoleRef } from "./Roles.ts"

/**
 * Slugs appear in URLs (`/acme/...`), so they can't collide with the web
 * app's own top-level routes.
 */
export const ReservedSlugs: ReadonlySet<string> = new Set([
  "api",
  "app",
  "admin",
  "invite",
  "login",
  "logout",
  "notifications",
  "onboarding",
  "settings",
  "new"
])

export const OrgSlug = Schema.String.check(
  Schema.isPattern(/^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/, {
    message: "Use lowercase letters, numbers and hyphens, not starting or ending with a hyphen"
  }),
  Schema.isBetweenLength(3, 40, { message: "Must be 3 to 40 characters" }),
  Schema.makeFilter((slug: string) => !ReservedSlugs.has(slug) || "This name is reserved")
)

export const OrgName = Schema.String.check(
  Schema.isTrimmed({ message: "Remove leading and trailing spaces" }),
  Schema.isBetweenLength(1, 80, { message: "Must be 1 to 80 characters" })
)

/** An organization together with the current user's role and permissions in it. */
export class MyOrg extends Schema.Class<MyOrg>("MyOrg")({
  id: OrgId,
  name: Schema.String,
  slug: Schema.String,
  role: RoleRef,
  permissions: Schema.Array(OrgPermission),
  createdAt: Schema.Date
}) {}

export const CreateOrg = Schema.Struct({
  name: OrgName,
  slug: OrgSlug
})
export type CreateOrg = typeof CreateOrg.Type

export const UpdateOrg = Schema.Struct({
  name: Schema.optional(OrgName),
  slug: Schema.optional(OrgSlug)
})
export type UpdateOrg = typeof UpdateOrg.Type

export class OrgsApi extends HttpApiGroup.make("orgs")
  .add(
    HttpApiEndpoint.get("list", "/orgs", {
      success: Schema.Array(MyOrg)
    }),
    HttpApiEndpoint.post("create", "/orgs", {
      payload: CreateOrg,
      success: MyOrg,
      error: Conflict
    }),
    HttpApiEndpoint.get("get", "/orgs/:orgId", {
      params: { orgId: OrgId },
      success: MyOrg,
      error: NotFound
    }),
    HttpApiEndpoint.patch("update", "/orgs/:orgId", {
      params: { orgId: OrgId },
      payload: UpdateOrg,
      success: MyOrg,
      error: [NotFound, Forbidden, Conflict]
    }),
    HttpApiEndpoint.delete("delete", "/orgs/:orgId", {
      params: { orgId: OrgId },
      error: [NotFound, Forbidden]
    })
  )
  .middleware(Authentication) {}
