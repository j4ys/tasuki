import { createFileRoute, redirect } from "@tanstack/react-router"
import { orgsQuery } from "../../lib/orgs.ts"

/** Sends you to your first org, or to onboarding if you don't belong to one yet. */
export const Route = createFileRoute("/_authed/")({
  beforeLoad: async ({ context }) => {
    const orgs = await context.queryClient.ensureQueryData(orgsQuery)
    const first = orgs[0]
    if (first) throw redirect({ to: "/$orgSlug", params: { orgSlug: first.slug } })
    throw redirect({ to: "/onboarding" })
  }
})
