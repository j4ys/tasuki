import { useQuery, useQueryClient } from "@tanstack/react-query"
import { Link } from "@tanstack/react-router"
import type { Board } from "@tasuki/domain/Boards"
import type { TaskTypeId } from "@tasuki/domain/Ids"
import type { MyOrg } from "@tasuki/domain/Orgs"
import type { Color } from "@tasuki/domain/Statuses"
import type { TaskDetail, UpdateTask } from "@tasuki/domain/Tasks"
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle
} from "@tasuki/ui/components/alert-dialog"
import { Button } from "@tasuki/ui/components/button"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger
} from "@tasuki/ui/components/dropdown-menu"
import { FieldError } from "@tasuki/ui/components/field"
import {
  LinkIcon,
  Maximize2Icon,
  MoreHorizontalIcon,
  PlusIcon,
  Trash2Icon,
  XIcon
} from "lucide-react"
import { useEffect, useState } from "react"
import { callApi } from "../../lib/api.ts"
import { errorMessage } from "../../lib/errors.ts"
import {
  labelsQuery,
  statusesQuery,
  taskQuery,
  tasksQuery,
  taskTypesQuery
} from "../../lib/tasks.ts"
import { useAssignableUsers, useTaskActions } from "../../lib/useTaskActions.ts"
import { DescriptionEditor } from "./DescriptionEditor.tsx"
import { StatusIcon, TaskTypeIcon } from "./icons.tsx"
import {
  AssigneePill,
  DuePill,
  LabelsPill,
  ParentPicker,
  PriorityPill,
  StatusPill,
  TypePill
} from "./TaskProperties.tsx"

/**
 * Everything about one task, editable where the user may: shown in the side
 * panel over the board and as a full page.
 */
export function TaskDetailView({
  org,
  board,
  number,
  variant,
  onOpenTask,
  onClose,
  onDeleted
}: {
  readonly org: MyOrg
  readonly board: Board
  readonly number: number
  readonly variant: "panel" | "page"
  /** Opens another task (a parent or child) in the same place. */
  readonly onOpenTask: (key: string) => void
  readonly onClose?: () => void
  readonly onDeleted: () => void
}) {
  const task = useQuery(taskQuery(board.id, number))
  if (task.isPending) return <p className="p-6 text-muted-foreground">Loading…</p>
  if (task.isError) {
    return (
      <div className="flex flex-col gap-3 p-6">
        <p className="font-semibold">Task not found</p>
        <p className="text-muted-foreground">It was deleted, or it isn't on this board.</p>
        {onClose && (
          <Button variant="outline" className="self-start" onClick={onClose}>
            Close
          </Button>
        )}
      </div>
    )
  }
  return (
    <Detail
      org={org}
      board={board}
      task={task.data}
      variant={variant}
      onOpenTask={onOpenTask}
      onDeleted={onDeleted}
      {...(onClose ? { onClose } : {})}
    />
  )
}

function Detail({
  org,
  board,
  task,
  variant,
  onOpenTask,
  onClose,
  onDeleted
}: {
  readonly org: MyOrg
  readonly board: Board
  readonly task: TaskDetail
  readonly variant: "panel" | "page"
  readonly onOpenTask: (key: string) => void
  readonly onClose?: () => void
  readonly onDeleted: () => void
}) {
  const queryClient = useQueryClient()
  const statuses = useQuery(statusesQuery(board.id))
  const labels = useQuery(labelsQuery(board.id))
  const allTasks = useQuery(tasksQuery(board.id))
  const taskTypes = useQuery(taskTypesQuery(board.id))
  const typeList = taskTypes.data ?? []
  const typeMap = new Map(typeList.map((t) => [t.id as string, t]))
  const people = useAssignableUsers(org, board)
  const actions = useTaskActions(board)
  const [title, setTitle] = useState(task.title)
  const [confirmDelete, setConfirmDelete] = useState(false)
  const [childTitle, setChildTitle] = useState("")
  const [childTypeId, setChildTypeId] = useState<TaskTypeId | undefined>(undefined)

  useEffect(() => setTitle(task.title), [task.title])

  const canEdit = task.canEdit
  const canAssign = canEdit && board.permissions.includes("task:assign")
  const canCreate = board.permissions.includes("task:create")
  const canDelete = board.permissions.includes("task:delete")
  const canTag = canEdit
  const statusList = statuses.data ?? []
  const category = statusList.find((s) => s.id === task.statusId)?.category

  const change = (changes: UpdateTask) => actions.update.mutate({ taskId: task.id, changes })
  const saveTitle = () => {
    const trimmed = title.trim()
    if (trimmed && trimmed !== task.title) change({ title: trimmed })
    else setTitle(task.title)
  }
  const createLabel = async (name: string, color: Color) => {
    const label = await callApi((client) =>
      client.labels.create({ params: { boardId: board.id }, payload: { name, color } })
    )
    await queryClient.invalidateQueries({ queryKey: labelsQuery(board.id).queryKey })
    return label
  }
  const addChild = async () => {
    const trimmed = childTitle.trim()
    if (!trimmed || !chosenChildType) return
    await actions.create.mutateAsync({
      title: trimmed,
      parentId: task.id,
      typeId: chosenChildType,
      statusId: statusList[0]?.id ?? task.statusId
    })
    setChildTitle("")
    await queryClient.invalidateQueries({ queryKey: taskQuery(board.id, task.number).queryKey })
  }

  // What the board's hierarchy allows (Board settings › Hierarchy).
  const ownType = typeMap.get(task.typeId)
  const parentType = task.parent ? typeMap.get(task.parent.typeId) : undefined
  const parentCandidates = (allTasks.data ?? []).filter(
    (t) => t.id !== task.id && typeMap.get(t.typeId)?.childTypeIds.includes(task.typeId)
  )
  const typeChoices = typeList.filter(
    (t) =>
      !t.hidden && (parentType ? parentType.childTypeIds.includes(t.id) : t.level !== "subtask")
  )
  const childTypes = typeList.filter((t) => !t.hidden && ownType?.childTypeIds.includes(t.id))
  const chosenChildType = childTypes.find((t) => t.id === childTypeId)?.id ?? childTypes[0]?.id
  const error = actions.update.error ?? actions.create.error ?? actions.remove.error
  const pct = task.childCount === 0 ? 0 : Math.round((100 * task.childrenDone) / task.childCount)
  const childKind = task.level === "epic" ? "Tasks" : "Subtasks"

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex min-h-[46px] items-center gap-1 border-b pr-3 pl-6">
        <TaskTypeIcon type={typeMap.get(task.typeId)} />
        <span className="mr-auto ml-1 text-xs text-muted-foreground tabular-nums">{task.key}</span>
        {variant === "panel" && (
          <Button asChild variant="ghost" size="icon-sm" className="text-muted-foreground">
            <Link
              to="/$orgSlug/t/$taskKey"
              params={{ orgSlug: org.slug, taskKey: task.key }}
              aria-label="Open as a full page"
            >
              <Maximize2Icon />
            </Link>
          </Button>
        )}
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button
              variant="ghost"
              size="icon-sm"
              aria-label="More actions"
              className="text-muted-foreground"
            >
              <MoreHorizontalIcon />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuItem
              onSelect={() =>
                void navigator.clipboard.writeText(
                  `${window.location.origin}/${org.slug}/t/${task.key}`
                )
              }
            >
              <LinkIcon />
              Copy link
            </DropdownMenuItem>
            {canDelete && (
              <>
                <DropdownMenuSeparator />
                <DropdownMenuItem variant="destructive" onSelect={() => setConfirmDelete(true)}>
                  <Trash2Icon />
                  Delete task
                </DropdownMenuItem>
              </>
            )}
          </DropdownMenuContent>
        </DropdownMenu>
        {onClose && (
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label="Close task"
            className="text-muted-foreground"
            onClick={onClose}
          >
            <XIcon />
          </Button>
        )}
      </div>

      <div className="flex min-h-0 flex-1 flex-col gap-[22px] overflow-y-auto px-6 pt-5 pb-7">
        <div className="flex flex-col gap-3">
          <ParentPicker
            level={task.level}
            parent={task.parent}
            candidates={parentCandidates}
            types={typeMap}
            disabled={!canEdit}
            onChange={(parentId) => change({ parentId })}
          />
          {canEdit ? (
            <textarea
              aria-label="Title"
              rows={1}
              value={title}
              maxLength={200}
              onChange={(e) => setTitle(e.target.value.replace(/\n/g, " "))}
              onBlur={saveTitle}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault()
                  e.currentTarget.blur()
                }
                if (e.key === "Escape") setTitle(task.title)
              }}
              className="field-sizing-content -mx-1.5 resize-none rounded-md bg-transparent px-1.5 text-xl leading-[27px] font-semibold tracking-[-0.015em] outline-none hover:bg-accent focus:bg-accent"
            />
          ) : (
            <h2 className="text-xl leading-[27px] font-semibold tracking-[-0.015em]">
              {task.title}
            </h2>
          )}
          <div className="flex flex-wrap items-center gap-2">
            <StatusPill
              statuses={statusList}
              value={task.statusId}
              disabled={!canEdit}
              onChange={(statusId) => {
                actions.move.mutate(
                  { taskId: task.id, statusId },
                  {
                    onSuccess: () =>
                      queryClient.invalidateQueries({
                        queryKey: taskQuery(board.id, task.number).queryKey
                      })
                  }
                )
              }}
            />
            <PriorityPill
              value={task.priority}
              disabled={!canEdit}
              onChange={(priority) => change({ priority })}
            />
            <AssigneePill
              value={task.assignee}
              people={people}
              disabled={!canAssign}
              onChange={(assigneeId) => change({ assigneeId })}
            />
            <DuePill
              value={task.dueDate}
              overdueCategory={category}
              disabled={!canEdit}
              onChange={(dueDate) => change({ dueDate })}
            />
            <LabelsPill
              value={task.labelIds}
              labels={labels.data ?? []}
              disabled={!canEdit}
              canCreate={canTag}
              onChange={(labelIds) => change({ labelIds })}
              onCreate={createLabel}
            />
            <TypePill
              types={typeList}
              choices={typeChoices}
              value={task.typeId}
              disabled={!canEdit}
              onChange={(typeId) => change({ typeId })}
            />
          </div>
          <p className="text-muted-foreground">Reported by {task.reporter.name}</p>
          <FieldError>{error && errorMessage(error)}</FieldError>
        </div>

        <DescriptionEditor
          value={task.description}
          editable={canEdit}
          saving={actions.update.isPending}
          onSave={(description) =>
            actions.update.mutateAsync({ taskId: task.id, changes: { description } })
          }
        />

        {task.level !== "subtask" && (task.childCount > 0 || canCreate) && (
          <section className="flex flex-col gap-2">
            <div className="flex items-center gap-3">
              <h3 className="font-semibold">{childKind}</h3>
              {task.childCount > 0 && (
                <>
                  <span className="text-muted-foreground">
                    {task.childrenDone} of {task.childCount} done
                  </span>
                  <span
                    role="progressbar"
                    aria-label={`${childKind} done`}
                    aria-valuenow={pct}
                    aria-valuemin={0}
                    aria-valuemax={100}
                    className="h-1 w-24 overflow-hidden rounded-full bg-secondary"
                  >
                    <span className="block h-full bg-primary" style={{ width: `${pct}%` }} />
                  </span>
                </>
              )}
            </div>
            <div className="overflow-hidden rounded-lg border empty:hidden">
              {task.children.map((child) => {
                const status = statusList.find((s) => s.id === child.statusId)
                return (
                  <button
                    key={child.id}
                    type="button"
                    onClick={() => onOpenTask(child.key)}
                    className="flex h-9 w-full items-center gap-2.5 border-t px-3 text-left first:border-t-0 hover:bg-accent"
                  >
                    {status && <StatusIcon color={status.color} category={status.category} />}
                    <span className="shrink-0 text-xs whitespace-nowrap text-muted-foreground tabular-nums">
                      {child.key}
                    </span>
                    <span
                      className={`truncate ${status?.category === "done" ? "text-muted-foreground line-through" : ""}`}
                    >
                      {child.title}
                    </span>
                    <span className="ml-auto shrink-0 text-xs text-muted-foreground">
                      {status?.name}
                    </span>
                  </button>
                )
              })}
            </div>
            {canCreate && childTypes.length > 0 && (
              <label className="flex h-8 items-center gap-2 rounded-md border border-dashed border-input px-2.5 text-muted-foreground focus-within:border-ring">
                <PlusIcon className="size-3.75" />
                {childTypes.length > 1 && (
                  <select
                    aria-label="Type of the new child"
                    value={chosenChildType}
                    onChange={(e) => setChildTypeId(e.target.value as TaskTypeId)}
                    className="bg-transparent text-foreground outline-none"
                  >
                    {childTypes.map((t) => (
                      <option key={t.id} value={t.id} className="bg-popover">
                        {t.name}
                      </option>
                    ))}
                  </select>
                )}
                <input
                  aria-label={`Add ${task.level === "epic" ? "a task" : "a subtask"}`}
                  placeholder={`Add ${task.level === "epic" ? "a task" : "a subtask"}, then Enter`}
                  value={childTitle}
                  onChange={(e) => setChildTitle(e.target.value)}
                  onKeyDown={(e) => e.key === "Enter" && void addChild()}
                  className="flex-1 bg-transparent text-foreground outline-none placeholder:text-muted-foreground"
                />
              </label>
            )}
          </section>
        )}
      </div>

      <AlertDialog open={confirmDelete} onOpenChange={setConfirmDelete}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete {task.key}?</AlertDialogTitle>
            <AlertDialogDescription>
              {task.level === "standard" && task.childCount > 0
                ? `Its ${task.childCount} subtasks are deleted too. This can't be undone.`
                : task.level === "epic" && task.childCount > 0
                  ? "Its tasks stay on the board, no longer part of an epic. This can't be undone."
                  : "This can't be undone."}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <Button
              variant="destructive"
              disabled={actions.remove.isPending}
              onClick={() =>
                actions.remove.mutate(task.id, {
                  onSuccess: () => {
                    setConfirmDelete(false)
                    onDeleted()
                  }
                })
              }
            >
              Delete task
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  )
}
