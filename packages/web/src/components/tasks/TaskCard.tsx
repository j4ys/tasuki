import type { Label, StatusCategory } from "@tasuki/domain/Statuses"
import type { TaskSummary } from "@tasuki/domain/Tasks"
import type { TaskType } from "@tasuki/domain/TaskTypes"
import { GitBranchIcon } from "lucide-react"
import type { CSSProperties, HTMLAttributes, Ref } from "react"
import { colorStyles, dueInfo } from "../../lib/tasks.ts"
import { UserAvatar } from "../UserAvatar.tsx"
import { ColorDot, PriorityIcon, TaskTypeIcon } from "./icons.tsx"

/** A task as a card on the board (see `SortableTaskCard` for the draggable one). */
export function TaskCard({
  task,
  types,
  labels,
  category,
  selected = false,
  dragging = false,
  ref,
  className = "",
  style,
  ...props
}: {
  readonly task: TaskSummary
  readonly types: ReadonlyMap<string, TaskType>
  readonly labels: ReadonlyMap<string, Label>
  readonly category: StatusCategory | undefined
  readonly selected?: boolean
  readonly dragging?: boolean
  readonly ref?: Ref<HTMLElement>
} & HTMLAttributes<HTMLElement>) {
  const due = task.dueDate && category !== "done" ? dueInfo(task.dueDate, category) : null
  const taskLabels = task.labelIds.flatMap((id) => labels.get(id) ?? [])
  const type = types.get(task.typeId)
  const tintStyle: CSSProperties | undefined = type
    ? ({ ...style, "--type-dot": colorStyles[type.color].dot } as CSSProperties)
    : style
  return (
    <article
      ref={ref}
      aria-label={`${task.key} ${task.title}`}
      data-selected={selected ? "true" : undefined}
      {...props}
      style={tintStyle}
      className={`flex cursor-pointer flex-col gap-2 rounded-lg px-3.5 pt-3 pb-[13px] transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring ${
        type
          ? "task-card-tinted"
          : `border border-transparent bg-card hover:bg-accent ${selected ? "bg-selected shadow-[inset_0_0_0_1px_var(--primary)]" : ""}`
      } ${dragging ? "opacity-40" : ""} ${className}`}
    >
      <div className="flex min-h-5 items-center gap-1.5 text-muted-foreground">
        <TaskTypeIcon type={type} />
        <span className="shrink-0 text-xs tabular-nums">{task.key}</span>
        <span className="ml-auto flex shrink-0">
          {task.assignee ? (
            <span title={task.assignee.name}>
              <UserAvatar
                name={task.assignee.name}
                image={task.assignee.image}
                className="size-5 text-[10px]"
              />
            </span>
          ) : (
            <span
              role="img"
              aria-label="Unassigned"
              title="Unassigned"
              className="size-5 rounded-full border-[1.5px] border-dashed border-[#77767F]"
            />
          )}
        </span>
      </div>
      <p
        className={`text-sm leading-[19px] font-medium [overflow-wrap:anywhere] ${category === "done" ? "text-muted-foreground" : ""}`}
      >
        {task.title}
      </p>
      <div className="flex flex-wrap items-center gap-x-[11px] gap-y-1 text-xs text-muted-foreground">
        <PriorityIcon priority={task.priority} />
        {taskLabels.map((label) => (
          <span key={label.id} className="flex items-center gap-1.5 whitespace-nowrap">
            <ColorDot color={label.color} />
            {label.name}
          </span>
        ))}
        {due && (
          <span className={`whitespace-nowrap ${due.overdue ? "text-destructive" : ""}`}>
            {due.text}
          </span>
        )}
        {task.childCount > 0 && (
          <span
            title={`${task.childrenDone} of ${task.childCount} ${task.level === "epic" ? "tasks" : "subtasks"} done`}
            className="flex items-center gap-[5px]"
          >
            <GitBranchIcon className="size-3.5" />
            {task.childrenDone}/{task.childCount}
          </span>
        )}
      </div>
    </article>
  )
}
