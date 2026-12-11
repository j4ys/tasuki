import { queryOptions } from "@tanstack/react-query"
import type { BoardId } from "@tasuki/domain/Ids"
import type { Color, StatusCategory } from "@tasuki/domain/Statuses"
import type { Priority, TaskSummary } from "@tasuki/domain/Tasks"
import type { TaskLevel } from "@tasuki/domain/TaskTypes"
import { callApi } from "./api.ts"

export const statusesQuery = (boardId: BoardId) =>
  queryOptions({
    queryKey: ["boards", boardId, "statuses"],
    queryFn: ({ signal }) =>
      callApi((client) => client.statuses.list({ params: { boardId } }), { signal }),
    staleTime: 60_000
  })

export const labelsQuery = (boardId: BoardId) =>
  queryOptions({
    queryKey: ["boards", boardId, "labels"],
    queryFn: ({ signal }) =>
      callApi((client) => client.labels.list({ params: { boardId } }), { signal }),
    staleTime: 60_000
  })

export const taskTypesQuery = (boardId: BoardId) =>
  queryOptions({
    queryKey: ["boards", boardId, "task-types"],
    queryFn: ({ signal }) =>
      callApi((client) => client.taskTypes.list({ params: { boardId } }), { signal }),
    staleTime: 60_000
  })

/** Every live task on the board, in column order. Filters are applied in the browser. */
export const tasksQuery = (boardId: BoardId) =>
  queryOptions({
    queryKey: ["boards", boardId, "tasks", "all"],
    queryFn: ({ signal }) =>
      callApi((client) => client.tasks.list({ params: { boardId }, query: {} }), { signal }),
    staleTime: 10_000
  })

export const taskQuery = (boardId: BoardId, number: number) =>
  queryOptions({
    queryKey: ["boards", boardId, "tasks", "number", number],
    queryFn: ({ signal }) =>
      callApi((client) => client.tasks.getByNumber({ params: { boardId, number } }), { signal }),
    retry: false
  })

/** Everything about a board's tasks, to refresh after a change. */
export const boardTasksKey = (boardId: BoardId) => ["boards", boardId, "tasks"] as const

/** `WEB-42` → `{ boardKey: "WEB", number: 42 }`, or null if it isn't a task key. */
export const parseTaskKey = (key: string) => {
  const match = /^([A-Za-z][A-Za-z0-9]{1,9})-([1-9][0-9]{0,8})$/.exec(key)
  return match ? { boardKey: match[1] ?? "", number: Number(match[2]) } : null
}

/**
 * The design's color pairs. `dot` marks statuses (column headers, status
 * pills); `fg` on `bg` shows labels.
 */
export const colorStyles: Record<Color, { dot: string; fg: string; bg: string }> = {
  gray: { dot: "#8B8FA3", fg: "#C6C6CE", bg: "#26262B" },
  blue: { dot: "#4C9BFF", fg: "#8FD3FF", bg: "#152C40" },
  orange: { dot: "#FF9F2E", fg: "#FFC48A", bg: "#3A2614" },
  violet: { dot: "#B57BFF", fg: "#CDB9FF", bg: "#2B2347" },
  green: { dot: "#35C97F", fg: "#84E6BC", bg: "#12332A" },
  red: { dot: "#FF6B5E", fg: "#FF9E94", bg: "#3D1C18" },
  yellow: { dot: "#FFC530", fg: "#FFE08A", bg: "#3A3012" },
  pink: { dot: "#FF7AB6", fg: "#FFA6CB", bg: "#401D2F" }
}

export const colorNames: Record<Color, string> = {
  gray: "Gray",
  blue: "Blue",
  orange: "Orange",
  violet: "Violet",
  green: "Green",
  red: "Red",
  yellow: "Yellow",
  pink: "Pink"
}

export const categoryNames: Record<StatusCategory, string> = {
  todo: "To do",
  in_progress: "In progress",
  done: "Done"
}

export const priorityStyles: Record<Priority, { label: string; color: string }> = {
  urgent: { label: "Urgent", color: "#FF8474" },
  high: { label: "High", color: "#FFB057" },
  medium: { label: "Medium", color: "#8CC4FF" },
  low: { label: "Low", color: "#A3A2AE" }
}

export const levelNames: Record<TaskLevel, string> = {
  epic: "Epic level",
  standard: "Standard level",
  subtask: "Subtask level"
}

export const levelHelp: Record<TaskLevel, string> = {
  epic: "Big pieces of work that hold standard tasks.",
  standard: "Everyday work. Can belong to an epic and hold subtasks.",
  subtask: "Steps of a standard task."
}

const today = () => {
  const now = new Date()
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`
}

/**
 * How a due date reads: "Dec 18", or "Overdue, Dec 8" once it has passed for
 * a task that isn't done. Other years show the year.
 */
export const dueInfo = (dueDate: string, category: StatusCategory | undefined) => {
  const [year, month, day] = dueDate.split("-").map(Number)
  const date = new Date(year ?? 1970, (month ?? 1) - 1, day ?? 1)
  const text = date.toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
    ...(date.getFullYear() !== new Date().getFullYear() ? { year: "numeric" } : {})
  })
  const overdue = category !== "done" && dueDate < today()
  return { text: overdue ? `Overdue, ${text}` : text, overdue }
}

/** Filters for the board, as kept in the URL. */
export interface TaskFilterValues {
  readonly q?: string
  readonly status?: string
  readonly assignee?: string
  readonly label?: string
  /** A task type id. */
  readonly type?: string
}

export const matchesFilters = (task: TaskSummary, filters: TaskFilterValues): boolean => {
  const q = filters.q?.trim().toLowerCase()
  if (q && !`${task.key} ${task.title}`.toLowerCase().includes(q)) return false
  if (filters.status && task.statusId !== filters.status) return false
  if (filters.assignee) {
    if (
      filters.assignee === "none" ? task.assignee !== null : task.assignee?.id !== filters.assignee
    ) {
      return false
    }
  }
  if (filters.label && !task.labelIds.some((id) => id === filters.label)) return false
  if (filters.type && task.typeId !== filters.type) return false
  return true
}

/**
 * Where a card dropped at `index` in a column goes, for the move API: after
 * the card above it, or before the card below when it lands on top.
 */
export const dropTarget = (
  column: ReadonlyArray<string>,
  index: number
): { after?: string; before?: string } => {
  const above = column[index - 1]
  if (above !== undefined) return { after: above }
  const below = column[index + 1]
  return below !== undefined ? { before: below } : {}
}
