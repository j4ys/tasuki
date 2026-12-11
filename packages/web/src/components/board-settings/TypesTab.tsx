import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import type { Board } from "@tasuki/domain/Boards"
import type { TaskTypeId } from "@tasuki/domain/Ids"
import type { Color } from "@tasuki/domain/Statuses"
import {
  type TaskLevel,
  type TaskType,
  type TaskTypeIcon as TaskTypeIconName,
  TaskTypeIcons,
  type UpdateTaskType
} from "@tasuki/domain/TaskTypes"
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
import { Checkbox } from "@tasuki/ui/components/checkbox"
import { FieldError } from "@tasuki/ui/components/field"
import { Input } from "@tasuki/ui/components/input"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from "@tasuki/ui/components/select"
import { ArrowDownIcon, ArrowUpIcon, Trash2Icon } from "lucide-react"
import { type FormEvent, useState } from "react"
import { callApi } from "../../lib/api.ts"
import { errorMessage } from "../../lib/errors.ts"
import {
  boardTasksKey,
  levelHelp,
  levelNames,
  tasksQuery,
  taskTypesQuery
} from "../../lib/tasks.ts"
import { TaskTypeIcon } from "../tasks/icons.tsx"
import { ColorSelect, plural } from "./ColumnsTab.tsx"
import { TypeHierarchy } from "./TypeHierarchy.tsx"

const levels = Object.keys(levelNames) as Array<TaskLevel>

const iconNames: Record<TaskTypeIconName, string> = {
  epic: "Diamond",
  task: "Check box",
  story: "Bookmark",
  bug: "Bug",
  subtask: "Branch",
  spike: "Lightning",
  chore: "Wrench",
  feature: "Star",
  improvement: "Trend up",
  question: "Question"
}

/**
 * The board's task types, by level: rename, change icon and color, hide,
 * reorder, add and delete. The first visible type of a level is the default
 * for new tasks at that level.
 */
export function TypesTab({ board }: { readonly board: Board }) {
  const queryClient = useQueryClient()
  const types = useQuery(taskTypesQuery(board.id))
  const tasks = useQuery(tasksQuery(board.id))
  const editable = board.permissions.includes("board:manage_types")
  const [deleting, setDeleting] = useState<TaskType | null>(null)
  const [name, setName] = useState("")
  const [level, setLevel] = useState<TaskLevel>("standard")
  const [icon, setIcon] = useState<TaskTypeIconName>("feature")
  const [color, setColor] = useState<Color>("yellow")

  const refresh = () =>
    Promise.all([
      queryClient.invalidateQueries({ queryKey: taskTypesQuery(board.id).queryKey }),
      queryClient.invalidateQueries({ queryKey: boardTasksKey(board.id) })
    ])

  const update = useMutation({
    mutationFn: (input: { typeId: TaskTypeId; changes: UpdateTaskType }) =>
      callApi((client) =>
        client.taskTypes.update({
          params: { boardId: board.id, typeId: input.typeId },
          payload: input.changes
        })
      ),
    onSettled: refresh
  })
  const reorder = useMutation({
    mutationFn: (typeIds: Array<TaskTypeId>) =>
      callApi((client) =>
        client.taskTypes.reorder({ params: { boardId: board.id }, payload: { typeIds } })
      ),
    onSettled: refresh
  })
  const create = useMutation({
    mutationFn: () =>
      callApi((client) =>
        client.taskTypes.create({
          params: { boardId: board.id },
          payload: { name: name.trim(), level, icon, color }
        })
      ),
    onSuccess: async () => {
      setName("")
      await refresh()
    }
  })

  const all = types.data ?? []
  const counts = new Map<string, number>()
  for (const task of tasks.data ?? []) counts.set(task.typeId, (counts.get(task.typeId) ?? 0) + 1)

  /** Swaps a type with its neighbour in the same level; positions are board-wide. */
  const move = (type: TaskType, by: -1 | 1) => {
    const sameLevel = all.filter((t) => t.level === type.level)
    const neighbour = sameLevel[sameLevel.indexOf(type) + by]
    if (!neighbour) return
    const ids = all.map((t) => t.id)
    const a = ids.indexOf(type.id)
    const b = ids.indexOf(neighbour.id)
    ;[ids[a], ids[b]] = [neighbour.id, type.id]
    reorder.mutate(ids)
  }

  const add = (event: FormEvent) => {
    event.preventDefault()
    if (name.trim()) create.mutate()
  }
  const error = update.error ?? reorder.error ?? create.error

  return (
    <div className="max-w-4xl space-y-6 px-7 py-6">
      <p className="text-muted-foreground">
        Kinds of tasks on this board. Each sits at a level that decides what it can belong to. The
        first visible type of a level is the default for new tasks.
      </p>
      {levels.map((lvl) => {
        const rows = all.filter((t) => t.level === lvl)
        return (
          <section key={lvl} className="space-y-2">
            <div>
              <h3 className="font-semibold">{levelNames[lvl]}</h3>
              <p className="text-muted-foreground">{levelHelp[lvl]}</p>
            </div>
            <div className="overflow-hidden rounded-xl border">
              {rows.map((type, index) => {
                const firstVisible = rows.find((t) => !t.hidden)?.id === type.id
                return (
                  <div
                    key={type.id}
                    className={`flex flex-wrap items-center gap-2 border-t px-3 py-2 first:border-t-0 ${type.hidden ? "opacity-60" : ""}`}
                  >
                    <TaskTypeIcon type={type} className="size-4" />
                    <Input
                      aria-label={`Name of ${type.name}`}
                      defaultValue={type.name}
                      key={type.name}
                      maxLength={30}
                      disabled={!editable}
                      onBlur={(e) => {
                        const value = e.target.value.trim()
                        if (value && value !== type.name) {
                          update.mutate({ typeId: type.id, changes: { name: value } })
                        } else e.target.value = type.name
                      }}
                      onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()}
                      className="h-7.5 min-w-28 flex-1"
                    />
                    <IconSelect
                      label={`Icon of ${type.name}`}
                      value={type.icon}
                      color={type.color}
                      disabled={!editable}
                      onChange={(value) =>
                        update.mutate({ typeId: type.id, changes: { icon: value } })
                      }
                    />
                    <ColorSelect
                      label={`Color of ${type.name}`}
                      value={type.color}
                      disabled={!editable}
                      onChange={(value) =>
                        update.mutate({ typeId: type.id, changes: { color: value } })
                      }
                    />
                    <span className="flex w-20 items-center gap-1.5 text-xs text-muted-foreground">
                      <Checkbox
                        id={`visible-${type.id}`}
                        checked={!type.hidden}
                        disabled={!editable}
                        aria-label={`${type.name} is offered for new tasks`}
                        onCheckedChange={(checked) =>
                          update.mutate({ typeId: type.id, changes: { hidden: checked !== true } })
                        }
                      />
                      <label htmlFor={`visible-${type.id}`}>
                        {type.hidden ? "Hidden" : firstVisible ? "Default" : "Visible"}
                      </label>
                    </span>
                    <span className="w-14 text-right text-xs text-muted-foreground">
                      {plural(counts.get(type.id) ?? 0, "task")}
                    </span>
                    {editable && (
                      <span className="flex">
                        <Button
                          variant="ghost"
                          size="icon-sm"
                          aria-label={`Move ${type.name} up`}
                          disabled={index === 0 || reorder.isPending}
                          onClick={() => move(type, -1)}
                        >
                          <ArrowUpIcon />
                        </Button>
                        <Button
                          variant="ghost"
                          size="icon-sm"
                          aria-label={`Move ${type.name} down`}
                          disabled={index === rows.length - 1 || reorder.isPending}
                          onClick={() => move(type, 1)}
                        >
                          <ArrowDownIcon />
                        </Button>
                        <Button
                          variant="ghost"
                          size="icon-sm"
                          aria-label={`Delete ${type.name}`}
                          className="text-muted-foreground"
                          onClick={() => setDeleting(type)}
                        >
                          <Trash2Icon />
                        </Button>
                      </span>
                    )}
                  </div>
                )
              })}
            </div>
          </section>
        )
      })}

      {editable && (
        <form onSubmit={add} className="flex flex-wrap items-center gap-2">
          <Input
            aria-label="New type name"
            placeholder="New type, e.g. Spike"
            maxLength={30}
            value={name}
            onChange={(e) => setName(e.target.value)}
            className="max-w-52"
          />
          <Select value={level} onValueChange={(value) => setLevel(value as TaskLevel)}>
            <SelectTrigger aria-label="New type level" className="w-40">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {levels.map((lvl) => (
                <SelectItem key={lvl} value={lvl}>
                  {levelNames[lvl]}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <IconSelect
            label="New type icon"
            value={icon}
            color={color}
            disabled={false}
            onChange={setIcon}
          />
          <ColorSelect label="New type color" value={color} disabled={false} onChange={setColor} />
          <Button
            type="submit"
            variant="outline"
            disabled={!name.trim()}
            loading={create.isPending}
          >
            {create.isPending ? "Adding…" : "Add type"}
          </Button>
        </form>
      )}
      <FieldError>{error && errorMessage(error)}</FieldError>
      <TypeHierarchy board={board} />
      {deleting && (
        <DeleteTypeDialog
          board={board}
          type={deleting}
          others={all.filter((t) => t.level === deleting.level && t.id !== deleting.id)}
          taskCount={counts.get(deleting.id) ?? 0}
          onClose={() => setDeleting(null)}
          onDeleted={refresh}
        />
      )}
    </div>
  )
}

function IconSelect({
  label,
  value,
  color,
  disabled,
  onChange
}: {
  readonly label: string
  readonly value: TaskTypeIconName
  readonly color: Color
  readonly disabled: boolean
  readonly onChange: (icon: TaskTypeIconName) => void
}) {
  return (
    <Select
      value={value}
      disabled={disabled}
      onValueChange={(v) => onChange(v as TaskTypeIconName)}
    >
      <SelectTrigger size="sm" aria-label={label} className="w-36">
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {TaskTypeIcons.map((icon) => (
          <SelectItem key={icon} value={icon}>
            <TaskTypeIcon type={{ name: iconNames[icon], icon, color }} />
            {iconNames[icon]}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  )
}

/** "Delete Bug?" — and, when tasks use it, which type of the same level they become. */
function DeleteTypeDialog({
  board,
  type,
  others,
  taskCount,
  onClose,
  onDeleted
}: {
  readonly board: Board
  readonly type: TaskType
  readonly others: ReadonlyArray<TaskType>
  readonly taskCount: number
  readonly onClose: () => void
  readonly onDeleted: () => Promise<unknown>
}) {
  const [moveTo, setMoveTo] = useState<TaskTypeId | undefined>(
    others.find((t) => !t.hidden)?.id ?? others[0]?.id
  )
  const remove = useMutation({
    mutationFn: () =>
      callApi((client) =>
        client.taskTypes.delete({
          params: { boardId: board.id, typeId: type.id },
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
          <AlertDialogTitle>Delete “{type.name}”?</AlertDialogTitle>
          <AlertDialogDescription>
            {taskCount > 0
              ? `${plural(taskCount, "task")} ${taskCount === 1 ? "is" : "are"} ${type.name}. Choose what they become.`
              : "No tasks use it."}
          </AlertDialogDescription>
        </AlertDialogHeader>
        {taskCount > 0 && (
          <Select value={moveTo ?? ""} onValueChange={(value) => setMoveTo(value as TaskTypeId)}>
            <SelectTrigger aria-label="Change their type to" className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {others.map((t) => (
                <SelectItem key={t.id} value={t.id}>
                  <TaskTypeIcon type={t} />
                  {t.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        )}
        <FieldError>{remove.isError && errorMessage(remove.error)}</FieldError>
        <AlertDialogFooter>
          <AlertDialogCancel>Cancel</AlertDialogCancel>
          <Button variant="destructive" loading={remove.isPending} onClick={() => remove.mutate()}>
            {remove.isPending ? "Deleting…" : "Delete type"}
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}
