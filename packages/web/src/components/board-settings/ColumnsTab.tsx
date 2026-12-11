import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import type { Board } from "@tasuki/domain/Boards"
import type { StatusId } from "@tasuki/domain/Ids"
import {
  type Color,
  Colors,
  type Status,
  type StatusCategory,
  type UpdateStatus
} from "@tasuki/domain/Statuses"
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
import { FieldError } from "@tasuki/ui/components/field"
import { Input } from "@tasuki/ui/components/input"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from "@tasuki/ui/components/select"
import { ArrowLeftIcon, ArrowRightIcon, Trash2Icon } from "lucide-react"
import { type FormEvent, useState } from "react"
import { callApi } from "../../lib/api.ts"
import { errorMessage } from "../../lib/errors.ts"
import {
  boardTasksKey,
  categoryNames,
  colorNames,
  colorStyles,
  statusesQuery,
  tasksQuery
} from "../../lib/tasks.ts"
import { StatusIcon } from "../tasks/icons.tsx"

const categories = Object.keys(categoryNames) as Array<StatusCategory>

export const plural = (count: number, noun: string) => `${count} ${noun}${count === 1 ? "" : "s"}`

/** The board's columns: rename, recolor, recategorize, reorder, add and delete. */
export function ColumnsTab({ board }: { readonly board: Board }) {
  const queryClient = useQueryClient()
  const statuses = useQuery(statusesQuery(board.id))
  const tasks = useQuery(tasksQuery(board.id))
  const editable = board.permissions.includes("board:manage_statuses")
  const [deleting, setDeleting] = useState<Status | null>(null)
  const [name, setName] = useState("")
  const [category, setCategory] = useState<StatusCategory>("todo")

  const refresh = () =>
    Promise.all([
      queryClient.invalidateQueries({ queryKey: statusesQuery(board.id).queryKey }),
      queryClient.invalidateQueries({ queryKey: boardTasksKey(board.id) })
    ])

  const update = useMutation({
    mutationFn: (input: { statusId: StatusId; changes: UpdateStatus }) =>
      callApi((client) =>
        client.statuses.update({
          params: { boardId: board.id, statusId: input.statusId },
          payload: input.changes
        })
      ),
    onSettled: refresh
  })
  const reorder = useMutation({
    mutationFn: (statusIds: Array<StatusId>) =>
      callApi((client) =>
        client.statuses.reorder({ params: { boardId: board.id }, payload: { statusIds } })
      ),
    onSettled: refresh
  })
  const create = useMutation({
    mutationFn: () =>
      callApi((client) =>
        client.statuses.create({
          params: { boardId: board.id },
          payload: {
            name: name.trim(),
            category,
            // A color not used yet, if there is one.
            color: Colors.find((c) => !(statuses.data ?? []).some((s) => s.color === c)) ?? "gray"
          }
        })
      ),
    onSuccess: async () => {
      setName("")
      await refresh()
    }
  })

  const list = statuses.data ?? []
  const counts = new Map<string, number>()
  for (const task of tasks.data ?? [])
    counts.set(task.statusId, (counts.get(task.statusId) ?? 0) + 1)
  const move = (index: number, by: -1 | 1) => {
    const ids = list.map((s) => s.id)
    const [moved] = ids.splice(index, 1)
    if (moved) ids.splice(index + by, 0, moved)
    reorder.mutate(ids)
  }
  const error = update.error ?? reorder.error ?? create.error

  const add = (event: FormEvent) => {
    event.preventDefault()
    if (name.trim()) create.mutate()
  }

  return (
    <div className="max-w-3xl space-y-5 px-7 py-6">
      <p className="text-muted-foreground">
        The board's columns, left to right. The category says what a column means whatever it's
        called; each category needs at least one column.
      </p>
      <div className="overflow-hidden rounded-xl border">
        {list.map((status, index) => (
          <div
            key={status.id}
            className="flex flex-wrap items-center gap-2 border-t px-3 py-2 first:border-t-0"
          >
            <StatusIcon color={status.color} category={status.category} />
            <Input
              aria-label={`Name of ${status.name}`}
              defaultValue={status.name}
              key={status.name}
              maxLength={40}
              disabled={!editable}
              onBlur={(e) => {
                const value = e.target.value.trim()
                if (value && value !== status.name) {
                  update.mutate({ statusId: status.id, changes: { name: value } })
                } else e.target.value = status.name
              }}
              onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()}
              className="h-7.5 min-w-32 flex-1"
            />
            <Select
              value={status.category}
              disabled={!editable}
              onValueChange={(value) =>
                update.mutate({
                  statusId: status.id,
                  changes: { category: value as StatusCategory }
                })
              }
            >
              <SelectTrigger size="sm" aria-label={`Category of ${status.name}`} className="w-32">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {categories.map((c) => (
                  <SelectItem key={c} value={c}>
                    {categoryNames[c]}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <ColorSelect
              label={`Color of ${status.name}`}
              value={status.color}
              disabled={!editable}
              onChange={(color) => update.mutate({ statusId: status.id, changes: { color } })}
            />
            <span className="w-14 text-right text-xs text-muted-foreground">
              {plural(counts.get(status.id) ?? 0, "task")}
            </span>
            {editable && (
              <span className="flex">
                <Button
                  variant="ghost"
                  size="icon-sm"
                  aria-label={`Move ${status.name} left`}
                  disabled={index === 0 || reorder.isPending}
                  onClick={() => move(index, -1)}
                >
                  <ArrowLeftIcon />
                </Button>
                <Button
                  variant="ghost"
                  size="icon-sm"
                  aria-label={`Move ${status.name} right`}
                  disabled={index === list.length - 1 || reorder.isPending}
                  onClick={() => move(index, 1)}
                >
                  <ArrowRightIcon />
                </Button>
                <Button
                  variant="ghost"
                  size="icon-sm"
                  aria-label={`Delete ${status.name}`}
                  className="text-muted-foreground"
                  onClick={() => setDeleting(status)}
                >
                  <Trash2Icon />
                </Button>
              </span>
            )}
          </div>
        ))}
      </div>
      {editable && (
        <form onSubmit={add} className="flex flex-wrap items-center gap-2">
          <Input
            aria-label="New column name"
            placeholder="New column"
            maxLength={40}
            value={name}
            onChange={(e) => setName(e.target.value)}
            className="max-w-60"
          />
          <Select value={category} onValueChange={(value) => setCategory(value as StatusCategory)}>
            <SelectTrigger aria-label="New column category" className="w-36">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {categories.map((c) => (
                <SelectItem key={c} value={c}>
                  {categoryNames[c]}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Button
            type="submit"
            variant="outline"
            disabled={!name.trim()}
            loading={create.isPending}
          >
            {create.isPending ? "Adding…" : "Add column"}
          </Button>
        </form>
      )}
      <FieldError>{error && errorMessage(error)}</FieldError>
      {deleting && (
        <DeleteColumnDialog
          board={board}
          status={deleting}
          others={list.filter((s) => s.id !== deleting.id)}
          taskCount={counts.get(deleting.id) ?? 0}
          onClose={() => setDeleting(null)}
          onDeleted={refresh}
        />
      )}
    </div>
  )
}

export function ColorSelect({
  label,
  value,
  disabled,
  onChange
}: {
  readonly label: string
  readonly value: Color
  readonly disabled: boolean
  readonly onChange: (color: Color) => void
}) {
  return (
    <Select value={value} disabled={disabled} onValueChange={(v) => onChange(v as Color)}>
      <SelectTrigger size="sm" aria-label={label} className="w-28">
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {Colors.map((color) => (
          <SelectItem key={color} value={color}>
            <span
              className="size-2.5 rounded-full"
              style={{ background: colorStyles[color].dot }}
            />
            {colorNames[color]}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  )
}

/** "Delete In review?" — and, when it has tasks, where they go. */
function DeleteColumnDialog({
  board,
  status,
  others,
  taskCount,
  onClose,
  onDeleted
}: {
  readonly board: Board
  readonly status: Status
  readonly others: ReadonlyArray<Status>
  readonly taskCount: number
  readonly onClose: () => void
  readonly onDeleted: () => Promise<unknown>
}) {
  const [moveTo, setMoveTo] = useState<StatusId | undefined>(
    others.find((s) => s.category === status.category)?.id ?? others[0]?.id
  )
  const remove = useMutation({
    mutationFn: () =>
      callApi((client) =>
        client.statuses.delete({
          params: { boardId: board.id, statusId: status.id },
          query: taskCount > 0 && moveTo ? { moveTo } : {}
        })
      ),
    onSuccess: async () => {
      onClose()
      await onDeleted()
    }
  })
  return (
    <AlertDialog open onOpenChange={(open) => !open && onClose()}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>Delete “{status.name}”?</AlertDialogTitle>
          <AlertDialogDescription>
            {taskCount > 0
              ? `Choose where its ${taskCount} ${taskCount === 1 ? "task goes" : "tasks go"}.`
              : "It has no tasks."}
          </AlertDialogDescription>
        </AlertDialogHeader>
        {taskCount > 0 && (
          <Select value={moveTo ?? ""} onValueChange={(value) => setMoveTo(value as StatusId)}>
            <SelectTrigger aria-label="Move tasks to" className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {others.map((s) => (
                <SelectItem key={s.id} value={s.id}>
                  <StatusIcon color={s.color} category={s.category} />
                  {s.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        )}
        <FieldError>{remove.isError && errorMessage(remove.error)}</FieldError>
        <AlertDialogFooter>
          <AlertDialogCancel>Cancel</AlertDialogCancel>
          <Button variant="destructive" loading={remove.isPending} onClick={() => remove.mutate()}>
            {remove.isPending ? "Deleting…" : "Delete column"}
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}
