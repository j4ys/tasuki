import { useSuspenseQuery } from "@tanstack/react-query"
import { createFileRoute, Link, notFound, Outlet, useNavigate } from "@tanstack/react-router"
import type { OrgPermission } from "@tasuki/domain/Permissions"
import { orgsQuery } from "../../lib/orgs.ts"

/** Layout for everything inside an org: sidebar with the org switcher and navigation. */
export const Route = createFileRoute("/_authed/$orgSlug")({
  beforeLoad: async ({ context, params }) => {
    const orgs = await context.queryClient.ensureQueryData(orgsQuery)
    if (!orgs.some((org) => org.slug === params.orgSlug)) throw notFound()
  },
  component: OrgLayout,
  notFoundComponent: () => (
    <main className="mx-auto max-w-md p-8">
      <h1 className="text-xl font-semibold">Organization not found</h1>
      <p className="mt-1 text-neutral-500">It doesn't exist, or you aren't a member.</p>
      <Link to="/" className="mt-4 inline-block text-sm underline">
        Go to your organizations
      </Link>
    </main>
  )
})

/** The current org; only valid below the `$orgSlug` route. */
export function useOrg() {
  const { orgSlug } = Route.useParams()
  const { data: orgs } = useSuspenseQuery(orgsQuery)
  const org = orgs.find((o) => o.slug === orgSlug)
  if (!org) throw notFound()
  return org
}

const settingsLinks: ReadonlyArray<{
  readonly to:
    | "/$orgSlug/settings/general"
    | "/$orgSlug/settings/members"
    | "/$orgSlug/settings/invitations"
  readonly label: string
  readonly permission?: OrgPermission
}> = [
  { to: "/$orgSlug/settings/general", label: "General" },
  { to: "/$orgSlug/settings/members", label: "Members" },
  { to: "/$orgSlug/settings/invitations", label: "Invitations", permission: "org:invite" }
]

function OrgLayout() {
  const org = useOrg()
  const { data: orgs } = useSuspenseQuery(orgsQuery)
  const navigate = useNavigate()
  const linkClass = "block rounded-md px-2 py-1 text-sm hover:bg-neutral-100"
  const activeProps = { className: "bg-neutral-100 font-medium" }

  return (
    <div className="flex min-h-[calc(100vh-53px)]">
      <aside className="w-56 shrink-0 border-r border-neutral-200 bg-white p-3">
        <select
          aria-label="Organization"
          value={org.slug}
          onChange={(e) => {
            if (e.target.value === "") void navigate({ to: "/onboarding" })
            else void navigate({ to: "/$orgSlug", params: { orgSlug: e.target.value } })
          }}
          className="w-full rounded-md border border-neutral-300 bg-white px-2 py-1.5 text-sm font-medium"
        >
          {orgs.map((o) => (
            <option key={o.id} value={o.slug}>
              {o.name}
            </option>
          ))}
          <option value="">+ New organization</option>
        </select>

        <nav className="mt-4 space-y-0.5">
          <Link
            to="/$orgSlug"
            params={{ orgSlug: org.slug }}
            activeOptions={{ exact: true }}
            className={linkClass}
            activeProps={activeProps}
          >
            Boards
          </Link>
          <p className="px-2 pt-4 pb-1 text-xs font-medium text-neutral-500 uppercase">Settings</p>
          {settingsLinks
            .filter((link) => !link.permission || org.permissions.includes(link.permission))
            .map((link) => (
              <Link
                key={link.to}
                to={link.to}
                params={{ orgSlug: org.slug }}
                className={linkClass}
                activeProps={activeProps}
              >
                {link.label}
              </Link>
            ))}
        </nav>
      </aside>
      <div className="min-w-0 flex-1">
        <Outlet />
      </div>
    </div>
  )
}
