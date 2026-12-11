import { useSuspenseQuery } from "@tanstack/react-query"
import { createFileRoute, Link, notFound, useNavigate } from "@tanstack/react-router"
import { Button } from "@tasuki/ui/components/button"
import { ChevronRightIcon } from "lucide-react"
import { TaskDetailView } from "../../../../components/tasks/TaskDetailView.tsx"
import { boardByKeyQuery } from "../../../../lib/boards.ts"
import { orgsQuery } from "../../../../lib/orgs.ts"
import { parseTaskKey } from "../../../../lib/tasks.ts"
import { useOrg } from "../../$orgSlug.tsx"

/** A task as a full page, at `/:orgSlug/t/WEB-42`. */
export const Route = createFileRoute("/_authed/$orgSlug/t/$taskKey")({
  beforeLoad: async ({ context, params }) => {
    const parsed = parseTaskKey(params.taskKey)
    const orgs = await context.queryClient.ensureQueryData(orgsQuery)
    const org = orgs.find((o) => o.slug === params.orgSlug)
    if (!parsed || !org) throw notFound()
    await context.queryClient
      .ensureQueryData(boardByKeyQuery(org.id, parsed.boardKey))
      .catch(() => {
        throw notFound()
      })
  },
  component: TaskPage,
  notFoundComponent: TaskNotFound
})

function TaskPage() {
  const org = useOrg()
  const { taskKey } = Route.useParams()
  const navigate = useNavigate()
  const parsed = parseTaskKey(taskKey)
  const board = useSuspenseQuery(boardByKeyQuery(org.id, parsed?.boardKey ?? "")).data
  if (!parsed) throw notFound()

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <nav
        aria-label="Breadcrumb"
        className="flex min-h-[46px] items-center gap-1.5 border-b px-4 text-muted-foreground"
      >
        <Link
          to="/$orgSlug/b/$boardKey"
          params={{ orgSlug: org.slug, boardKey: board.key }}
          className="font-medium hover:text-foreground"
        >
          {board.name}
        </Link>
        <ChevronRightIcon className="size-3.5" />
        <span className="text-foreground tabular-nums">{taskKey.toUpperCase()}</span>
      </nav>
      <div className="mx-auto flex min-h-0 w-full max-w-3xl flex-1 flex-col">
        <TaskDetailView
          org={org}
          board={board}
          number={parsed.number}
          variant="page"
          onOpenTask={(key) =>
            void navigate({
              to: "/$orgSlug/t/$taskKey",
              params: { orgSlug: org.slug, taskKey: key }
            })
          }
          onDeleted={() =>
            void navigate({
              to: "/$orgSlug/b/$boardKey",
              params: { orgSlug: org.slug, boardKey: board.key }
            })
          }
        />
      </div>
    </div>
  )
}

function TaskNotFound() {
  const org = useOrg()
  return (
    <div className="mx-auto max-w-md p-8">
      <h1 className="text-xl font-semibold">Task not found</h1>
      <p className="mt-1 text-muted-foreground">
        It doesn't exist, or you don't have access to its board.
      </p>
      <Button asChild variant="outline" className="mt-4">
        <Link to="/$orgSlug" params={{ orgSlug: org.slug }}>
          Go to boards
        </Link>
      </Button>
    </div>
  )
}
