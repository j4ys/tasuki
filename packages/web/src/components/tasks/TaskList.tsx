import type { StatusId } from "@tasuki/domain/Ids"
import type { Label, Status } from "@tasuki/domain/Statuses"
import type { TaskSummary } from "@tasuki/domain/Tasks"
import type { TaskType } from "@tasuki/domain/TaskTypes"
import { Button } from "@tasuki/ui/components/button"
import { ChevronDownIcon, ChevronRightIcon, PlusIcon } from "lucide-react"
import { type CSSProperties, useState } from "react"
import { colorStyles, dueInfo } from "../../lib/tasks.ts"
import { UserAvatar } from "../UserAvatar.tsx"
import { ColorDot, PriorityIcon, StatusIcon, TaskTypeIcon } from "./icons.tsx"

/** The board as a list, one collapsible group per status. */
export function TaskList({
  statuses,
  tasks,
  types,
  labels,
  selectedId,
  canCreate,
  onOpen,
  onCreate
}: {
  readonly statuses: ReadonlyArray<Status>
  readonly tasks: ReadonlyArray<TaskSummary>
  readonly types: ReadonlyMap<string, TaskType>
  readonly labels: ReadonlyMap<string, Label>
  readonly selectedId?: string | undefined
  readonly canCreate: boolean
  readonly onOpen: (task: TaskSummary) => void
  readonly onCreate: (statusId: StatusId, title: string) => Promise<unknown>
}) {
  const [closed, setClosed] = useState<ReadonlySet<string>>(new Set())
  const [adding, setAdding] = useState<StatusId | null>(null)
  const [title, setTitle] = useState("")

  const toggle = (id: string) => {
    const next = new Set(closed)
    if (next.has(id)) next.delete(id)
    else next.add(id)
    setClosed(next)
  }

  return (
    <div className="min-h-0 flex-1 overflow-auto">
      {statuses.map((status) => {
        const rows = tasks.filter((t) => t.statusId === status.id)
        const open = !closed.has(status.id)
        return (
          <section key={status.id} aria-label={status.name} className="min-w-[640px]">
            <div className="flex h-9 items-center gap-2 border-b bg-muted pr-2.5 pl-2">
              <button
                type="button"
                aria-expanded={open}
                onClick={() => toggle(status.id)}
                className="flex h-7 items-center gap-[9px] rounded-md px-2 font-semibold hover:bg-accent"
              >
                {open ? (
                  <ChevronDownIcon className="size-3.5 text-muted-foreground" />
                ) : (
                  <ChevronRightIcon className="size-3.5 text-muted-foreground" />
                )}
                <StatusIcon color={status.color} category={status.category} />
                {status.name}
                <span className="font-normal text-muted-foreground">{rows.length}</span>
              </button>
              <span className="flex-1" />
              {canCreate && (
                <Button
                  variant="ghost"
                  size="icon-sm"
                  aria-label={`Add a task to ${status.name}`}
                  className="text-muted-foreground"
                  onClick={() => {
                    setAdding(status.id)
                    setClosed(new Set([...closed].filter((id) => id !== status.id)))
                  }}
                >
                  <PlusIcon />
                </Button>
              )}
            </div>
            {adding === status.id && (
              <input
                // biome-ignore lint/a11y/noAutofocus: opened by the user to type a title straight away
                autoFocus
                aria-label={`Add a task to ${status.name}`}
                placeholder="Task title, then Enter"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                onBlur={() => !title.trim() && setAdding(null)}
                onKeyDown={async (e) => {
                  if (e.key === "Escape") {
                    setTitle("")
                    setAdding(null)
                  }
                  if (e.key === "Enter" && title.trim()) {
                    await onCreate(status.id, title.trim())
                    setTitle("")
                  }
                }}
                className="h-[38px] w-full border border-primary bg-card px-3.5 outline-none"
              />
            )}
            {open &&
              rows.map((task) => {
                const due = task.dueDate ? dueInfo(task.dueDate, status.category) : null
                const type = types.get(task.typeId)
                const isSelected = task.id === selectedId
                const rowStyle: CSSProperties | undefined = type
                  ? ({ "--type-dot": colorStyles[type.color].dot } as CSSProperties)
                  : undefined
                return (
                  <button
                    key={task.id}
                    type="button"
                    data-selected={isSelected ? "true" : undefined}
                    style={rowStyle}
                    onClick={() => onOpen(task)}
                    className={`grid h-10 w-full grid-cols-[32px_minmax(0,1fr)_minmax(0,160px)_110px_36px] items-center gap-2 border-b px-3 text-left transition-colors ${
                      type
                        ? "task-row-tinted"
                        : `hover:bg-accent ${isSelected ? "bg-selected" : ""}`
                    }`}
                  >
                    <PriorityIcon priority={task.priority} />
                    <span className="flex min-w-0 items-center gap-2">
                      <TaskTypeIcon type={type} />
                      <span className="shrink-0 text-xs text-muted-foreground tabular-nums">
                        {task.key}
                      </span>
                      <span
                        className={`truncate font-medium ${status.category === "done" ? "text-muted-foreground" : ""}`}
                      >
                        {task.title}
                      </span>
                      {task.childCount > 0 && (
                        <span className="shrink-0 text-xs text-muted-foreground">
                          {task.childrenDone}/{task.childCount}
                        </span>
                      )}
                    </span>
                    <span className="flex min-w-0 items-center gap-2 text-xs text-muted-foreground">
                      {task.labelIds.slice(0, 2).map((id) => {
                        const label = labels.get(id)
                        return label ? (
                          <span key={id} className="flex min-w-0 items-center gap-1.5">
                            <ColorDot color={label.color} />
                            <span className="truncate">{label.name}</span>
                          </span>
                        ) : null
                      })}
                    </span>
                    <span
                      className={`text-xs ${due?.overdue ? "text-destructive" : "text-muted-foreground"}`}
                    >
                      {due?.text}
                    </span>
                    <span className="flex justify-end">
                      {task.assignee ? (
                        <UserAvatar
                          name={task.assignee.name}
                          image={task.assignee.image}
                          className="size-5 text-[10px]"
                        />
                      ) : (
                        <span
                          role="img"
                          aria-label="Unassigned"
                          className="size-5 rounded-full border-[1.5px] border-dashed border-[#77767F]"
                        />
                      )}
                    </span>
                  </button>
                )
              })}
            {open && rows.length === 0 && (
              <p className="border-b px-10 py-2.5 text-muted-foreground">No tasks</p>
            )}
          </section>
        )
      })}
    </div>
  )
}
