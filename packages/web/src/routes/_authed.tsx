import { createFileRoute, Outlet, redirect } from "@tanstack/react-router"
import { meQuery } from "../lib/auth.ts"

/** Layout for every page that requires a signed-in user. */
export const Route = createFileRoute("/_authed")({
  beforeLoad: async ({ context, location }) => {
    const me = await context.queryClient.ensureQueryData(meQuery)
    if (!me) throw redirect({ to: "/login", search: { redirect: location.href } })
  },
  component: Outlet
})
