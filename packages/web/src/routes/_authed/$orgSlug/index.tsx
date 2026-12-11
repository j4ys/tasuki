import { createFileRoute } from "@tanstack/react-router"
import { useOrg } from "../$orgSlug.tsx"

export const Route = createFileRoute("/_authed/$orgSlug/")({
  component: Boards
})

function Boards() {
  const org = useOrg()
  return (
    <main className="p-8">
      <h1 className="text-2xl font-semibold">{org.name}</h1>
      <p className="mt-1 text-muted-foreground">
        You're {/^[aeiou]/i.test(org.role.name) ? "an" : "a"} {org.role.name.toLowerCase()} here.
        Boards arrive in the next phase.
      </p>
    </main>
  )
}
