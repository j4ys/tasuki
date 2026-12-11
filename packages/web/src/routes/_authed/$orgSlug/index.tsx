import { useQuery } from "@tanstack/react-query"
import { createFileRoute, Link } from "@tanstack/react-router"
import type { BoardStatus } from "@tasuki/domain/Boards"
import { Badge } from "@tasuki/ui/components/badge"
import { Button } from "@tasuki/ui/components/button"
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle
} from "@tasuki/ui/components/empty"
import { FieldError } from "@tasuki/ui/components/field"
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow
} from "@tasuki/ui/components/table"
import { ArchiveIcon, LockIcon, PlusIcon, SquareKanbanIcon, UsersIcon } from "lucide-react"
import { useState } from "react"
import { Can } from "../../../components/Can.tsx"
import { CreateBoardDialog } from "../../../components/CreateBoardDialog.tsx"
import { PageHeader } from "../../../components/PageHeader.tsx"
import { boardsQuery } from "../../../lib/boards.ts"
import { errorMessage } from "../../../lib/errors.ts"
import { useOrg } from "../$orgSlug.tsx"

/** The org's boards the user can see; `?status=archived` shows archived ones. */
export const Route = createFileRoute("/_authed/$orgSlug/")({
  validateSearch: (search: Record<string, unknown>): { status?: BoardStatus } =>
    search.status === "archived" ? { status: "archived" } : {},
  component: Boards
})

function Boards() {
  const org = useOrg()
  const { status = "active" } = Route.useSearch()
  const boards = useQuery(boardsQuery(org.id, status))
  const [creating, setCreating] = useState(false)
  const archived = status === "archived"

  return (
    <>
      <PageHeader
        title={archived ? "Archived boards" : "Boards"}
        actions={
          <>
            <Button asChild variant="ghost" className="text-muted-foreground">
              <Link
                to="/$orgSlug"
                params={{ orgSlug: org.slug }}
                search={archived ? {} : { status: "archived" }}
              >
                {archived ? (
                  "Back to boards"
                ) : (
                  <>
                    <ArchiveIcon />
                    Archived
                  </>
                )}
              </Link>
            </Button>
            <Can perm="board:create">
              <Button onClick={() => setCreating(true)}>
                <PlusIcon />
                New board
              </Button>
            </Can>
          </>
        }
      />
      <div className="flex-1 overflow-auto px-7 py-6">
        {boards.isPending && <p className="text-muted-foreground">Loading…</p>}
        {boards.isError && <FieldError>{errorMessage(boards.error)}</FieldError>}
        {boards.data?.length === 0 &&
          (archived ? (
            <p className="text-muted-foreground">No archived boards.</p>
          ) : (
            <Empty>
              <EmptyHeader>
                <EmptyMedia className="text-primary">
                  <SquareKanbanIcon className="size-6.5" />
                </EmptyMedia>
                <EmptyTitle>No boards yet</EmptyTitle>
                <EmptyDescription>
                  {org.permissions.includes("board:create")
                    ? "Create one to start planning work."
                    : "Ask an admin to add you to a board."}
                </EmptyDescription>
              </EmptyHeader>
              <Can perm="board:create">
                <EmptyContent>
                  <Button onClick={() => setCreating(true)}>Create a board</Button>
                </EmptyContent>
              </Can>
            </Empty>
          ))}
        {boards.data && boards.data.length > 0 && (
          <div className="overflow-hidden rounded-xl border">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="pl-4">Board</TableHead>
                  <TableHead>Key</TableHead>
                  <TableHead className="pr-4">Who can see it</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {boards.data.map((board) => (
                  <TableRow key={board.id} className="h-11">
                    <TableCell className="pl-4">
                      <Link
                        to="/$orgSlug/b/$boardKey"
                        params={{ orgSlug: org.slug, boardKey: board.key }}
                        className="font-medium hover:underline"
                      >
                        {board.name}
                      </Link>
                      {board.description && (
                        <p className="max-w-md truncate text-xs text-muted-foreground">
                          {board.description}
                        </p>
                      )}
                    </TableCell>
                    <TableCell className="text-muted-foreground tabular-nums">
                      {board.key}
                    </TableCell>
                    <TableCell className="pr-4">
                      {board.visibility === "private" ? (
                        <Badge variant="outline">
                          <LockIcon />
                          Board members
                        </Badge>
                      ) : (
                        <Badge variant="outline">
                          <UsersIcon />
                          Everyone · {board.defaultRole.name}
                        </Badge>
                      )}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        )}
      </div>
      <CreateBoardDialog org={org} open={creating} onOpenChange={setCreating} />
    </>
  )
}
