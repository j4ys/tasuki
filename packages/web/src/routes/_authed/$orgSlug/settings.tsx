import { createFileRoute, Link, Outlet } from "@tanstack/react-router"
import type { OrgPermission } from "@tasuki/domain/Permissions"
import { activeTabClass, PageHeader, tabClass } from "../../../components/PageHeader.tsx"
import { can } from "../../../lib/orgs.ts"
import { useOrg } from "../$orgSlug.tsx"

/** Settings pages share a header with a tab per page. */
export const Route = createFileRoute("/_authed/$orgSlug/settings")({
  component: SettingsLayout
})

const tabs: ReadonlyArray<{
  readonly to:
    | "/$orgSlug/settings/general"
    | "/$orgSlug/settings/members"
    | "/$orgSlug/settings/invitations"
    | "/$orgSlug/settings/roles"
  readonly label: string
  readonly permission?: OrgPermission
}> = [
  { to: "/$orgSlug/settings/general", label: "General" },
  { to: "/$orgSlug/settings/members", label: "Members" },
  { to: "/$orgSlug/settings/invitations", label: "Invitations", permission: "org:invite" },
  { to: "/$orgSlug/settings/roles", label: "Roles", permission: "org:manage_roles" }
]

function SettingsLayout() {
  const org = useOrg()
  return (
    <>
      <PageHeader
        title="Settings"
        tabs={tabs
          .filter((tab) => !tab.permission || can(org, tab.permission))
          .map((tab) => (
            <Link
              key={tab.to}
              to={tab.to}
              params={{ orgSlug: org.slug }}
              className={tabClass}
              activeProps={{ className: activeTabClass, "aria-current": "page" }}
            >
              {tab.label}
            </Link>
          ))}
      />
      <div className="flex-1 overflow-auto">
        <Outlet />
      </div>
    </>
  )
}
