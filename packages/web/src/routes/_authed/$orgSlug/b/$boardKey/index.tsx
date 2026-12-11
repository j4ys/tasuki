import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { createFileRoute, Link } from "@tanstack/react-router"
import type { StatusId } from "@tasuki/domain/Ids"
import type { TaskSummary } from "@tasuki/domain/Tasks"
import { Badge } from "@tasuki/ui/components/badge"
import { Button } from "@tasuki/ui/components/button"
import { FieldError } from "@tasuki/ui/components/field"
import { Sheet, SheetContent, SheetDescription, SheetTitle } from "@tasuki/ui/components/sheet"
import {
  ArchiveIcon,
  EyeIcon,
  KanbanIcon,
  ListIcon,
  LockIcon,
  PlusIcon,
  SettingsIcon
} from "lucide-react"
import { useMemo } from "react"
import { Can } from "../../../../../components/Can.tsx"
import { KanbanBoard } from "../../../../../components/tasks/KanbanBoard.tsx"
import { TaskDetailView } from "../../../../../components/tasks/TaskDetailView.tsx"
import { FilterChips, TaskFilters } from "../../../../../components/tasks/TaskFilters.tsx"
import { TaskList } from "../../../../../components/tasks/TaskList.tsx"
import { callApi } from "../../../../../lib/api.ts"
import { boardsKey } from "../../../../../lib/boards.ts"
import { errorMessage } from "../../../../../lib/errors.ts"
import {
  labelsQuery,
  matchesFilters,
  parseTaskKey,
  statusesQuery,
  type TaskFilterValues,
  tasksQuery,
  taskTypesQuery
} from "../../../../../lib/tasks.ts"
import { useAssignableUsers, useTaskActions } from "../../../../../lib/useTaskActions.ts"
import { useOrg } from "../../../$orgSlug.tsx"
import { useBoard } from "../$boardKey.tsx"

interface BoardSearch extends TaskFilterValues {
  readonly view?: "list"
  /** The task open in the side panel, by key (`WEB-42`). */
  readonly task?: string
}

const text = (value: unknown) => (typeof value === "string" && value !== "" ? value : undefined)

/** The board: kanban or list, filters in the URL, and the open task in a side panel. */
export const Route = createFileRoute("/_authed/$orgSlug/b/$boardKey/")({
  validateSearch: (search: Record<string, unknown>): BoardSearch => {
    const out: { -readonly [K in keyof BoardSearch]?: BoardSearch[K] } = {}
    if (search.view === "list") out.view = "list"
    for (const key of ["task", "q", "status", "assignee", "label", "type"] as const) {
      const value = text(search[key])
      if (value) out[key] = value
    }
    return out
  },
  component: BoardPage
})

function BoardPage() {
  const org = useOrg()
  const board = useBoard()
  const search = Route.useSearch()
  const navigate = Route.useNavigate()
  const queryClient = useQueryClient()
  const statuses = useQuery(statusesQuery(board.id))
  const labels = useQuery(labelsQuery(board.id))
  const tasks = useQuery(tasksQuery(board.id))
  const taskTypes = useQuery(taskTypesQuery(board.id))
  const typeList = taskTypes.data ?? []
  const people = useAssignableUsers(org, board)
  const actions = useTaskActions(board)

  const restore = useMutation({
    mutationFn: () => callApi((client) => client.boards.restore({ params: { boardId: board.id } })),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: boardsKey(org.id) })
  })

  const filters: TaskFilterValues = {
    ...(search.q ? { q: search.q } : {}),
    ...(search.status ? { status: search.status } : {}),
    ...(search.assignee ? { assignee: search.assignee } : {}),
    ...(search.label ? { label: search.label } : {}),
    ...(search.type ? { type: search.type } : {})
  }
  const setFilters = (next: TaskFilterValues) =>
    void navigate({
      search: (prev) => ({
        ...(prev.view ? { view: prev.view } : {}),
        ...(prev.task ? { task: prev.task } : {}),
        ...next
      }),
      replace: true
    })
  const openTask = (key: string | undefined) =>
    void navigate({
      search: (prev) => {
        const { task: _, ...rest } = prev
        return key ? { ...rest, task: key } : rest
      }
    })

  const typeMap = useMemo(
    () => new Map((taskTypes.data ?? []).map((t) => [t.id as string, t])),
    [taskTypes.data]
  )
  const labelMap = useMemo(
    () => new Map((labels.data ?? []).map((l) => [l.id as string, l])),
    [labels.data]
  )
  const visible = (tasks.data ?? []).filter((t) => matchesFilters(t, filters))
  const shownStatuses = (statuses.data ?? []).filter(
    (s) => !filters.status || s.id === filters.status
  )
  const openNumber = search.task ? parseTaskKey(search.task)?.number : undefined
  const selected = (tasks.data ?? []).find((t) => t.number === openNumber)

  const canCreate = board.permissions.includes("task:create")
  const canMove =
    board.permissions.includes("task:update") || board.permissions.includes("task:update_own")
  const create = (statusId: StatusId, title: string) =>
    actions.create.mutateAsync({ title, statusId })
  const open = (task: TaskSummary) => openTask(task.key)

  const viewButton = (view: "board" | "list", label: string, icon: React.ReactNode) => {
    const active = (search.view ?? "board") === view
    return (
      <Link
        from={Route.fullPath}
        search={(prev) => {
          const { view: _, ...rest } = prev
          return view === "list" ? { ...rest, view: "list" as const } : rest
        }}
        aria-pressed={active}
        className={`flex h-6.5 items-center gap-1.5 rounded-full px-2.5 font-medium [&_svg]:size-3.5 ${active ? "bg-secondary text-foreground" : "text-muted-foreground hover:text-foreground"}`}
      >
        {icon}
        {label}
      </Link>
    )
  }

  return (
    <div className="relative flex min-h-0 flex-1 flex-col">
      <header className="flex min-h-[46px] flex-wrap items-center gap-x-2 gap-y-1 border-b pr-3.5 pl-4">
        <h1 className="mr-2.5 flex items-center gap-1.5 font-semibold">
          {board.name}
          {board.visibility === "private" && (
            <LockIcon
              role="img"
              aria-label="Private board"
              className="size-3.5 text-muted-foreground"
            />
          )}
        </h1>
        <nav aria-label="View" className="flex gap-0.5">
          {viewButton("board", "Board", <KanbanIcon />)}
          {viewButton("list", "List", <ListIcon />)}
        </nav>
        <span className="flex-1" />
        {!canCreate && board.archivedAt === null && (
          <Badge variant="outline" className="h-6.5 rounded-full px-2.5">
            <EyeIcon />
            View only
          </Badge>
        )}
        <TaskFilters
          filters={filters}
          statuses={statuses.data ?? []}
          labels={labels.data ?? []}
          types={typeList}
          people={people}
          onChange={setFilters}
        />
        {(board.permissions.includes("board:update") ||
          board.permissions.includes("board:manage_members") ||
          board.permissions.includes("board:manage_statuses") ||
          board.permissions.includes("board:manage_types")) && (
          <Button asChild variant="ghost" size="icon-sm" className="text-muted-foreground">
            <Link
              to="/$orgSlug/b/$boardKey/settings"
              params={{ orgSlug: org.slug, boardKey: board.key }}
              aria-label="Board settings"
            >
              <SettingsIcon />
            </Link>
          </Button>
        )}
        {canCreate && (
          <Button asChild size="sm">
            <Link
              to="/$orgSlug/b/$boardKey/new"
              params={{ orgSlug: org.slug, boardKey: board.key }}
            >
              <PlusIcon />
              New task
            </Link>
          </Button>
        )}
      </header>

      {board.archivedAt !== null && (
        <div className="flex flex-wrap items-center gap-3 border-b bg-selected px-4 py-2.5 text-[#FFE3A0]">
          <ArchiveIcon className="size-3.75" />
          <span className="flex-1">
            This board is archived. It's read-only until it's restored.
          </span>
          <Can perm="board:archive" board={board}>
            <Button variant="outline" loading={restore.isPending} onClick={() => restore.mutate()}>
              {restore.isPending ? "Restoring…" : "Restore board"}
            </Button>
          </Can>
          <FieldError className="w-full">
            {restore.isError && errorMessage(restore.error)}
          </FieldError>
        </div>
      )}

      <FilterChips
        filters={filters}
        statuses={statuses.data ?? []}
        labels={labels.data ?? []}
        types={typeList}
        people={people}
        onChange={setFilters}
      />
      {actions.move.isError && (
        <FieldError className="border-b px-4 py-2">
          Couldn't move the task: {errorMessage(actions.move.error)}
        </FieldError>
      )}

      {tasks.isPending || statuses.isPending ? (
        <p className="p-6 text-muted-foreground">Loading…</p>
      ) : tasks.isError || statuses.isError ? (
        <FieldError className="p-6">{errorMessage(tasks.error ?? statuses.error)}</FieldError>
      ) : search.view === "list" ? (
        <TaskList
          statuses={shownStatuses}
          tasks={visible}
          types={typeMap}
          labels={labelMap}
          selectedId={selected?.id}
          canCreate={canCreate}
          onOpen={open}
          onCreate={create}
        />
      ) : (
        <KanbanBoard
          statuses={shownStatuses}
          tasks={visible}
          types={typeMap}
          labels={labelMap}
          selectedId={selected?.id}
          canCreate={canCreate}
          canMove={canMove}
          onOpen={open}
          onCreate={create}
          onMove={(move) => actions.move.mutate(move)}
        />
      )}

      <Sheet open={openNumber !== undefined} onOpenChange={(next) => !next && openTask(undefined)}>
        <SheetContent
          side="right"
          className="flex w-full flex-col gap-0 border-input bg-card p-0 sm:max-w-[520px] [&>button:last-child]:hidden"
        >
          <SheetTitle className="sr-only">
            {selected ? `${selected.key} ${selected.title}` : "Task"}
          </SheetTitle>
          <SheetDescription className="sr-only">Task details</SheetDescription>
          {openNumber !== undefined && (
            <TaskDetailView
              key={openNumber}
              org={org}
              board={board}
              number={openNumber}
              variant="panel"
              onOpenTask={openTask}
              onClose={() => openTask(undefined)}
              onDeleted={() =>
                void navigate({
                  search: (prev) => {
                    const { task: _, ...rest } = prev
                    return rest
                  },
                  replace: true
                })
              }
            />
          )}
        </SheetContent>
      </Sheet>
    </div>
  )
}
