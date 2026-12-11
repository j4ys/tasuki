import { useSuspenseQuery } from "@tanstack/react-query"
import { createFileRoute, Link, notFound, Outlet } from "@tanstack/react-router"
import { Button } from "@tasuki/ui/components/button"
import { boardByKeyQuery } from "../../../../lib/boards.ts"
import { orgsQuery } from "../../../../lib/orgs.ts"
import { useOrg } from "../../$orgSlug.tsx"

/** Loads the board named in the URL. Boards the user can't see are "not found". */
export const Route = createFileRoute("/_authed/$orgSlug/b/$boardKey")({
  beforeLoad: async ({ context, params }) => {
    const orgs = await context.queryClient.ensureQueryData(orgsQuery)
    const org = orgs.find((o) => o.slug === params.orgSlug)
    if (!org) throw notFound()
    await context.queryClient
      .ensureQueryData(boardByKeyQuery(org.id, params.boardKey))
      .catch(() => {
        throw notFound()
      })
  },
  component: Outlet,
  notFoundComponent: BoardNotFound
})

/** The current board; only valid below the `$boardKey` route. */
export function useBoard() {
  const org = useOrg()
  const { boardKey } = Route.useParams()
  return useSuspenseQuery(boardByKeyQuery(org.id, boardKey)).data
}

function BoardNotFound() {
  const org = useOrg()
  return (
    <div className="mx-auto max-w-md p-8">
      <h1 className="text-xl font-semibold">Board not found</h1>
      <p className="mt-1 text-muted-foreground">
        It doesn't exist, or you don't have access to it.
      </p>
      <Button asChild variant="outline" className="mt-4">
        <Link to="/$orgSlug" params={{ orgSlug: org.slug }}>
          Go to boards
        </Link>
      </Button>
    </div>
  )
}
