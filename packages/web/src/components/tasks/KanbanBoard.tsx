import {
  type Announcements,
  type CollisionDetection,
  closestCorners,
  DndContext,
  type DragEndEvent,
  type DragOverEvent,
  DragOverlay,
  type DragStartEvent,
  KeyboardSensor,
  PointerSensor,
  pointerWithin,
  useDroppable,
  useSensor,
  useSensors
} from "@dnd-kit/core"
import {
  arrayMove,
  SortableContext,
  sortableKeyboardCoordinates,
  useSortable,
  verticalListSortingStrategy
} from "@dnd-kit/sortable"
import { CSS } from "@dnd-kit/utilities"
import type { StatusId, TaskId } from "@tasuki/domain/Ids"
import type { Label, Status } from "@tasuki/domain/Statuses"
import type { TaskSummary } from "@tasuki/domain/Tasks"
import type { TaskType } from "@tasuki/domain/TaskTypes"
import { Button } from "@tasuki/ui/components/button"
import { PlusIcon } from "lucide-react"
import { useMemo, useState } from "react"
import { dropTarget } from "../../lib/tasks.ts"
import { StatusIcon } from "./icons.tsx"
import { TaskCard } from "./TaskCard.tsx"

type Columns = Record<string, Array<TaskId>>

/**
 * What's under the pointer wins (the card, else its column). Corner distance
 * alone favours a nearby column's cards over a tall, mostly empty column.
 * Keyboard drags have no pointer, so they fall back to corners.
 */
const collisionDetection: CollisionDetection = (args) => {
  const underPointer = pointerWithin(args)
  return underPointer.length > 0 ? underPointer : closestCorners(args)
}

const group = (statuses: ReadonlyArray<Status>, tasks: ReadonlyArray<TaskSummary>): Columns => {
  const columns: Columns = Object.fromEntries(statuses.map((s) => [s.id, []]))
  for (const task of tasks) columns[task.statusId]?.push(task.id)
  return columns
}

export interface KanbanProps {
  readonly statuses: ReadonlyArray<Status>
  /** The tasks to show (already filtered), in column order. */
  readonly tasks: ReadonlyArray<TaskSummary>
  readonly types: ReadonlyMap<string, TaskType>
  readonly labels: ReadonlyMap<string, Label>
  readonly selectedId?: TaskId | undefined
  readonly canCreate: boolean
  readonly canMove: boolean
  readonly onOpen: (task: TaskSummary) => void
  readonly onCreate: (statusId: StatusId, title: string) => Promise<unknown>
  readonly onMove: (move: {
    readonly taskId: TaskId
    readonly statusId: StatusId
    readonly after?: TaskId
    readonly before?: TaskId
  }) => void
}

/**
 * The kanban board. Cards drag between and within columns with the mouse,
 * touch or keyboard (Space to pick up and drop, arrows to move, Escape to
 * cancel); Enter opens a card.
 */
export function KanbanBoard(props: KanbanProps) {
  const { statuses, tasks, types, labels } = props
  const byId = useMemo(() => new Map(tasks.map((t) => [t.id, t])), [tasks])
  const settled = useMemo(() => group(statuses, tasks), [statuses, tasks])
  // While dragging (and until the optimistic `tasks` update lands after drop),
  // keep the columns as the drag arranged them so the drop animation settles
  // into the new column instead of bouncing back to the old one.
  const [drag, setDrag] = useState<{
    readonly columns: Columns
    readonly baseTasks: ReadonlyArray<TaskSummary>
  } | null>(null)
  const [activeId, setActiveId] = useState<TaskId | null>(null)
  const activeDragColumns =
    drag && (activeId !== null || drag.baseTasks === tasks) ? drag.columns : null
  const columns = activeDragColumns ?? settled
  const statusName = (id: string) => statuses.find((s) => s.id === id)?.name ?? ""

  const sensors = useSensors(
    // A short distance before dragging starts, so a click still opens the card.
    useSensor(PointerSensor, { activationConstraint: { distance: 5 } }),
    useSensor(KeyboardSensor, {
      coordinateGetter: sortableKeyboardCoordinates,
      keyboardCodes: { start: ["Space"], cancel: ["Escape"], end: ["Space"] }
    })
  )

  const columnOf = (id: string, within: Columns) =>
    id in within ? id : Object.keys(within).find((key) => within[key]?.includes(id as TaskId))

  const onDragStart = ({ active }: DragStartEvent) => {
    setActiveId(active.id as TaskId)
    setDrag({ columns: settled, baseTasks: tasks })
  }

  // Moving over another column takes the card into it right away, so the
  // columns make room while dragging.
  const onDragOver = ({ active, over }: DragOverEvent) => {
    if (!over || !activeDragColumns) return
    const from = columnOf(String(active.id), activeDragColumns)
    const to = columnOf(String(over.id), activeDragColumns)
    if (!from || !to || from === to) return
    const target = activeDragColumns[to] ?? []
    const overIndex = target.indexOf(over.id as TaskId)
    const index = overIndex === -1 ? target.length : overIndex
    setDrag({
      baseTasks: tasks,
      columns: {
        ...activeDragColumns,
        [from]: (activeDragColumns[from] ?? []).filter((id) => id !== active.id),
        [to]: [...target.slice(0, index), active.id as TaskId, ...target.slice(index)]
      }
    })
  }

  const onDragEnd = ({ active, over }: DragEndEvent) => {
    const current = activeDragColumns
    setActiveId(null)
    if (!over || !current) {
      setDrag(null)
      return
    }
    const taskId = active.id as TaskId
    const to = columnOf(String(over.id), current)
    if (!to) {
      setDrag(null)
      return
    }
    let column = current[to] ?? []
    const overIndex = column.indexOf(over.id as TaskId)
    const fromIndex = column.indexOf(taskId)
    if (overIndex !== -1 && fromIndex !== -1 && overIndex !== fromIndex) {
      column = arrayMove(column, fromIndex, overIndex)
    }
    const index = column.indexOf(taskId)
    const task = byId.get(taskId)
    if (!task || index === -1) {
      setDrag(null)
      return
    }
    const unchanged = task.statusId === to && (settled[to] ?? []).indexOf(taskId) === index
    if (unchanged) {
      setDrag(null)
      return
    }
    setDrag({ columns: { ...current, [to]: column }, baseTasks: tasks })
    const target = dropTarget(column, index) as { after?: TaskId; before?: TaskId }
    props.onMove({ taskId, statusId: to as StatusId, ...target })
  }

  const announcements: Announcements = {
    onDragStart: ({ active }) => `Picked up ${byId.get(active.id as TaskId)?.key ?? "task"}.`,
    onDragOver: ({ active, over }) =>
      over
        ? `${byId.get(active.id as TaskId)?.key} is over ${statusName(columnOf(String(over.id), columns) ?? "")}.`
        : undefined,
    onDragEnd: ({ active, over }) =>
      over
        ? `Dropped ${byId.get(active.id as TaskId)?.key} in ${statusName(columnOf(String(over.id), columns) ?? "")}.`
        : `Dropped ${byId.get(active.id as TaskId)?.key}.`,
    onDragCancel: ({ active }) => `Moving ${byId.get(active.id as TaskId)?.key} was cancelled.`
  }

  const active = activeId ? byId.get(activeId) : undefined
  return (
    <DndContext
      sensors={sensors}
      collisionDetection={collisionDetection}
      accessibility={{ announcements }}
      onDragStart={onDragStart}
      onDragOver={onDragOver}
      onDragEnd={onDragEnd}
      onDragCancel={() => {
        setActiveId(null)
        setDrag(null)
      }}
    >
      <div className="grid min-h-0 flex-1 auto-cols-[minmax(260px,1fr)] grid-flow-col gap-2.5 overflow-x-auto p-3.5">
        {statuses.map((status) => (
          <Column
            key={status.id}
            status={status}
            taskIds={columns[status.id] ?? []}
            byId={byId}
            {...props}
          />
        ))}
      </div>
      <DragOverlay>
        {active ? (
          <TaskCard
            task={active}
            types={types}
            labels={labels}
            category={statuses.find((s) => s.id === active.statusId)?.category}
            className="rotate-1 shadow-2xl"
          />
        ) : null}
      </DragOverlay>
    </DndContext>
  )
}

function Column({
  status,
  taskIds,
  byId,
  types,
  labels,
  selectedId,
  canCreate,
  canMove,
  onOpen,
  onCreate
}: KanbanProps & {
  readonly status: Status
  readonly taskIds: ReadonlyArray<TaskId>
  readonly byId: ReadonlyMap<TaskId, TaskSummary>
}) {
  const { setNodeRef, isOver } = useDroppable({ id: status.id })
  const [adding, setAdding] = useState(false)
  const [title, setTitle] = useState("")
  const [saving, setSaving] = useState(false)

  const add = async () => {
    const trimmed = title.trim()
    if (!trimmed || saving) return
    setSaving(true)
    try {
      await onCreate(status.id, trimmed)
      setTitle("")
    } finally {
      setSaving(false)
    }
  }

  return (
    <section
      aria-label={status.name}
      className={`flex min-w-0 flex-col rounded-[10px] ${isOver ? "bg-selected" : ""}`}
    >
      <div className="flex h-[42px] shrink-0 items-center gap-2 pr-0.5 pl-1">
        <StatusIcon color={status.color} category={status.category} />
        <h2 className="font-semibold whitespace-nowrap">{status.name}</h2>
        <span className="text-muted-foreground">{taskIds.length}</span>
        <span className="flex-1" />
        {canCreate && (
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label={`Add a task to ${status.name}`}
            className="text-muted-foreground"
            onClick={() => setAdding(true)}
          >
            <PlusIcon />
          </Button>
        )}
      </div>
      {adding && (
        <input
          // biome-ignore lint/a11y/noAutofocus: opened by the user to type a title straight away
          autoFocus
          aria-label={`Add a task to ${status.name}`}
          placeholder="Task title, then Enter"
          value={title}
          disabled={saving}
          onChange={(e) => setTitle(e.target.value)}
          onBlur={() => !title.trim() && setAdding(false)}
          onKeyDown={(e) => {
            if (e.key === "Escape") {
              setTitle("")
              setAdding(false)
            }
            if (e.key === "Enter") void add()
          }}
          className="mb-2 h-[38px] w-full rounded-lg border border-primary bg-card px-3.5 outline-none"
        />
      )}
      <SortableContext id={status.id} items={[...taskIds]} strategy={verticalListSortingStrategy}>
        <div ref={setNodeRef} className="flex min-h-16 flex-1 flex-col gap-1.5">
          {taskIds.map((id) => {
            const task = byId.get(id)
            return task ? (
              <SortableCard
                key={id}
                task={task}
                types={types}
                labels={labels}
                status={status}
                selected={id === selectedId}
                disabled={!canMove}
                onOpen={onOpen}
              />
            ) : null
          })}
          {taskIds.length === 0 && <p className="px-1 py-2 text-muted-foreground">No tasks</p>}
        </div>
      </SortableContext>
    </section>
  )
}

function SortableCard({
  task,
  types,
  labels,
  status,
  selected,
  disabled,
  onOpen
}: {
  readonly task: TaskSummary
  readonly types: ReadonlyMap<string, TaskType>
  readonly labels: ReadonlyMap<string, Label>
  readonly status: Status
  readonly selected: boolean
  readonly disabled: boolean
  readonly onOpen: (task: TaskSummary) => void
}) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({
    id: task.id,
    disabled
  })
  return (
    <TaskCard
      ref={setNodeRef}
      task={task}
      types={types}
      labels={labels}
      category={status.category}
      selected={selected}
      dragging={isDragging}
      style={{ transform: CSS.Transform.toString(transform), transition }}
      {...attributes}
      {...listeners}
      tabIndex={0}
      onClick={() => onOpen(task)}
      onKeyDown={(event) => {
        listeners?.onKeyDown?.(event)
        if (event.key === "Enter") onOpen(task)
      }}
    />
  )
}
