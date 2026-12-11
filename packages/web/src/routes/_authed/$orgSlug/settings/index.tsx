import { createFileRoute, redirect } from "@tanstack/react-router"

export const Route = createFileRoute("/_authed/$orgSlug/settings/")({
  beforeLoad: ({ params }) => {
    throw redirect({ to: "/$orgSlug/settings/general", params, replace: true })
  }
})
