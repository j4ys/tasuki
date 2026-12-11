import { queryOptions } from "@tanstack/react-query"
import type { OrgId } from "@tasuki/domain/Ids"
import type { MyOrg } from "@tasuki/domain/Orgs"
import type { OrgPermission } from "@tasuki/domain/Permissions"
import { SystemRoleIds } from "@tasuki/domain/Roles"
import { callApi } from "./api.ts"

/** Orgs the signed-in user belongs to, with their role and permissions in each. */
export const orgsQuery = queryOptions({
  queryKey: ["orgs"],
  queryFn: ({ signal }) => callApi((client) => client.orgs.list(), { signal }),
  staleTime: 30_000
})

export const membersQuery = (orgId: OrgId) =>
  queryOptions({
    queryKey: ["orgs", orgId, "members"],
    queryFn: ({ signal }) =>
      callApi((client) => client.members.list({ params: { orgId } }), { signal })
  })

export const orgRolesQuery = (orgId: OrgId) =>
  queryOptions({
    queryKey: ["orgs", orgId, "roles", "org"],
    queryFn: ({ signal }) =>
      callApi((client) => client.roles.list({ params: { orgId }, query: { scope: "org" } }), {
        signal
      }),
    staleTime: 5 * 60_000
  })

export const invitationsQuery = (orgId: OrgId) =>
  queryOptions({
    queryKey: ["orgs", orgId, "invitations"],
    queryFn: ({ signal }) =>
      callApi((client) => client.invitations.list({ params: { orgId } }), { signal })
  })

/** Owners and admins: the only ones who can grant or take away Admin. */
export const isOrgAdmin = (org: MyOrg) =>
  org.role.id === SystemRoleIds.owner || org.role.id === SystemRoleIds.admin

/** Whether the current user holds a permission in the org. The server enforces it regardless. */
export const can = (org: MyOrg, permission: OrgPermission) => org.permissions.includes(permission)

/** Suggests a URL slug from an org name: "Acme Inc." → "acme-inc". */
export const slugify = (name: string) =>
  name
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40)
    .replace(/-+$/, "")
