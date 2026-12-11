import { createFileRoute, redirect } from "@tanstack/react-router"
import { orgsQuery } from "../../lib/orgs.ts"

/** Redirects `/notifications` into the user's org layout (`/:orgSlug/notifications`). */
export const Route = createFileRoute("/_authed/notifications")({
  beforeLoad: async ({ context }) => {
    const orgs = await context.queryClient.ensureQueryData(orgsQuery)
    const first = orgs[0]
    if (first) {
      throw redirect({
        to: "/$orgSlug/notifications",
        params: { orgSlug: first.slug }
      })
    }
    throw redirect({ to: "/onboarding" })
  }
})
