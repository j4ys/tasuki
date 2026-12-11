import { useMutation, useQueryClient } from "@tanstack/react-query"
import { createFileRoute, Link } from "@tanstack/react-router"
import { Badge } from "@tasuki/ui/components/badge"
import { Button } from "@tasuki/ui/components/button"
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle
} from "@tasuki/ui/components/empty"
import { FieldError } from "@tasuki/ui/components/field"
import { ArchiveIcon, EyeIcon, LockIcon, SettingsIcon, SquareKanbanIcon } from "lucide-react"
import { Can } from "../../../../../components/Can.tsx"
import { PageHeader } from "../../../../../components/PageHeader.tsx"
import { callApi } from "../../../../../lib/api.ts"
import { boardsKey } from "../../../../../lib/boards.ts"
import { errorMessage } from "../../../../../lib/errors.ts"
import { useOrg } from "../../../$orgSlug.tsx"
import { useBoard } from "../$boardKey.tsx"

/** The board itself. Tasks and the kanban arrive in Phase 4. */
export const Route = createFileRoute("/_authed/$orgSlug/b/$boardKey/")({
  component: BoardPage
})

function BoardPage() {
  const org = useOrg()
  const board = useBoard()
  const queryClient = useQueryClient()
  const restore = useMutation({
    mutationFn: () => callApi((client) => client.boards.restore({ params: { boardId: board.id } })),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: boardsKey(org.id) })
  })
  const manages =
    board.permissions.includes("board:update") || board.permissions.includes("board:manage_members")

  return (
    <>
      <PageHeader
        title={
          <span className="flex items-center gap-2">
            {board.name}
            <span className="font-normal text-muted-foreground tabular-nums">{board.key}</span>
            {board.visibility === "private" && (
              <LockIcon
                role="img"
                aria-label="Private board"
                className="size-3.75 text-muted-foreground"
              />
            )}
          </span>
        }
        actions={
          <>
            {!board.permissions.includes("task:create") && board.archivedAt === null && (
              <Badge variant="outline">
                <EyeIcon />
                View only
              </Badge>
            )}
            {(manages || board.archivedAt !== null) && (
              <Button asChild variant="outline">
                <Link
                  to="/$orgSlug/b/$boardKey/settings"
                  params={{ orgSlug: org.slug, boardKey: board.key }}
                >
                  <SettingsIcon />
                  Settings
                </Link>
              </Button>
            )}
          </>
        }
      />
      {board.archivedAt !== null && (
        <div className="flex flex-wrap items-center gap-3 border-b bg-selected px-7 py-3 text-[#FFE3A0]">
          <ArchiveIcon className="size-3.75" />
          <span className="flex-1">
            This board is archived. It's read-only until it's restored.
          </span>
          <Can perm="board:archive" board={board}>
            <Button variant="outline" disabled={restore.isPending} onClick={() => restore.mutate()}>
              Restore board
            </Button>
          </Can>
          <FieldError className="w-full">
            {restore.isError && errorMessage(restore.error)}
          </FieldError>
        </div>
      )}
      <div className="flex flex-1 items-center justify-center p-8">
        <Empty>
          <EmptyHeader>
            <EmptyMedia className="text-primary">
              <SquareKanbanIcon className="size-6.5" />
            </EmptyMedia>
            <EmptyTitle>No tasks yet</EmptyTitle>
            <EmptyDescription>
              {board.description || "Tasks and the kanban board arrive in the next phase."}
            </EmptyDescription>
          </EmptyHeader>
        </Empty>
      </div>
    </>
  )
}
