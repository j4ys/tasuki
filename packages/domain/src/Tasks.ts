import { Schema } from "effect"
import { HttpApiEndpoint, HttpApiGroup } from "effect/http-api"
import { Authentication, User, UserId } from "./Auth.ts"
import { Forbidden, NotFound, ValidationError } from "./Errors.ts"
import { BoardId, LabelId, StatusId, TaskId, TaskTypeId } from "./Ids.ts"
import { TaskLevel } from "./TaskTypes.ts"

export const Priorities = ["urgent", "high", "medium", "low"] as const
export const Priority = Schema.Literals(Priorities)
export type Priority = typeof Priority.Type

export const TaskTitle = Schema.String.check(
  Schema.isTrimmed({ message: "Remove leading and trailing spaces" }),
  Schema.isBetweenLength(1, 200, { message: "Must be 1 to 200 characters" })
)

/** A calendar date, `YYYY-MM-DD`. Due dates have no time or time zone. */
export const DueDate = Schema.String.check(
  Schema.isPattern(/^\d{4}-\d{2}-\d{2}$/, { message: "Use YYYY-MM-DD" }),
  Schema.makeFilter(
    (date: string) =>
      new Date(`${date}T00:00:00Z`).toISOString().startsWith(date) || "Not a real date"
  )
)

/**
 * A Tiptap document. Nodes inside are passed through as they are; the editor
 * owns their shape. Limited in size so one task can't hold megabytes.
 */
export const RichText = Schema.Struct({
  type: Schema.Literal("doc"),
  content: Schema.optional(Schema.Array(Schema.Unknown))
}).check(
  Schema.makeFilter(
    (doc: unknown) => JSON.stringify(doc).length <= 100_000 || "The description is too long"
  )
)
export type RichText = typeof RichText.Type

/** A short reference to a task, e.g. its parent. */
export class TaskRef extends Schema.Class<TaskRef>("TaskRef")({
  id: TaskId,
  key: Schema.String,
  level: TaskLevel,
  typeId: TaskTypeId,
  title: Schema.String
}) {}

/** A task as shown on cards and in lists. */
export class TaskSummary extends Schema.Class<TaskSummary>("TaskSummary")({
  id: TaskId,
  boardId: BoardId,
  /** The board key and number, e.g. `WEB-42`. */
  key: Schema.String,
  number: Schema.Int,
  /** The task's type (a board's Story, Bug, …) and that type's level. */
  typeId: TaskTypeId,
  level: TaskLevel,
  title: Schema.String,
  statusId: StatusId,
  priority: Priority,
  dueDate: Schema.NullOr(Schema.String),
  assignee: Schema.NullOr(User),
  labelIds: Schema.Array(LabelId),
  parentId: Schema.NullOr(TaskId),
  /** Order within the column; compare as plain strings. */
  position: Schema.String,
  childCount: Schema.Int,
  /** Children in a `done` status. */
  childrenDone: Schema.Int,
  createdAt: Schema.Date,
  updatedAt: Schema.Date
}) {}

/** A task with everything the detail view shows. */
export class TaskDetail extends TaskSummary.extend<TaskDetail>("TaskDetail")({
  description: Schema.NullOr(RichText),
  reporter: User,
  parent: Schema.NullOr(TaskRef),
  children: Schema.Array(TaskSummary),
  /** The current user's own permission to edit this task (`task:update`, or `task:update_own` here). */
  canEdit: Schema.Boolean,
  /** Whether the current user is watching this task for notifications. */
  watching: Schema.Boolean,
  watcherCount: Schema.Int
}) {}

export class WatchState extends Schema.Class<WatchState>("WatchState")({
  watching: Schema.Boolean,
  watcherCount: Schema.Int
}) {}

export const CreateTask = Schema.Struct({
  title: TaskTitle,
  /**
   * Defaults to the board's first visible standard type, or its first
   * subtask type under a standard task.
   */
  typeId: Schema.optional(TaskTypeId),
  /** Defaults to the board's first status. */
  statusId: Schema.optional(StatusId),
  parentId: Schema.optional(TaskId),
  assigneeId: Schema.optional(UserId),
  priority: Schema.optional(Priority),
  dueDate: Schema.optional(DueDate),
  labelIds: Schema.optional(Schema.Array(LabelId)),
  description: Schema.optional(RichText)
})
export type CreateTask = typeof CreateTask.Type

/** `null` clears a field. */
export const UpdateTask = Schema.Struct({
  title: Schema.optional(TaskTitle),
  /** May change the level (Story → Epic), if the parent and children still fit. */
  typeId: Schema.optional(TaskTypeId),
  parentId: Schema.optional(Schema.NullOr(TaskId)),
  assigneeId: Schema.optional(Schema.NullOr(UserId)),
  priority: Schema.optional(Priority),
  dueDate: Schema.optional(Schema.NullOr(DueDate)),
  labelIds: Schema.optional(Schema.Array(LabelId)),
  description: Schema.optional(Schema.NullOr(RichText))
})
export type UpdateTask = typeof UpdateTask.Type

/**
 * Puts a task in a column, right after `after` or right before `before`
 * (tasks in that column), or at the end when neither is given. The server
 * works out the position.
 */
export const MoveTask = Schema.Struct({
  statusId: StatusId,
  after: Schema.optional(TaskId),
  before: Schema.optional(TaskId)
})
export type MoveTask = typeof MoveTask.Type

/** Filters for listing tasks. `assignee=none` means unassigned. */
export const TaskFilters = {
  status: Schema.optional(StatusId),
  assignee: Schema.optional(Schema.Union([UserId, Schema.Literal("none")])),
  label: Schema.optional(LabelId),
  type: Schema.optional(TaskTypeId),
  q: Schema.optional(Schema.String.check(Schema.isMaxLength(200)))
}

export class TasksApi extends HttpApiGroup.make("tasks")
  .add(
    HttpApiEndpoint.get("list", "/boards/:boardId/tasks", {
      params: { boardId: BoardId },
      query: TaskFilters,
      success: Schema.Array(TaskSummary),
      error: NotFound
    }),
    HttpApiEndpoint.post("create", "/boards/:boardId/tasks", {
      params: { boardId: BoardId },
      payload: CreateTask,
      success: TaskDetail,
      error: [NotFound, Forbidden, ValidationError]
    }),
    HttpApiEndpoint.get("get", "/tasks/:taskId", {
      params: { taskId: TaskId },
      success: TaskDetail,
      error: NotFound
    }),
    // Task URLs use the key (`/acme/t/WEB-42`): the board key, then the number.
    HttpApiEndpoint.get("getByNumber", "/boards/:boardId/tasks/by-number/:number", {
      params: { boardId: BoardId, number: Schema.NumberFromString.check(Schema.isInt()) },
      success: TaskDetail,
      error: NotFound
    }),
    HttpApiEndpoint.patch("update", "/tasks/:taskId", {
      params: { taskId: TaskId },
      payload: UpdateTask,
      success: TaskDetail,
      error: [NotFound, Forbidden, ValidationError]
    }),
    HttpApiEndpoint.post("move", "/tasks/:taskId/move", {
      params: { taskId: TaskId },
      payload: MoveTask,
      success: TaskSummary,
      error: [NotFound, Forbidden, ValidationError]
    }),
    /** Deletes the task and its subtasks; an epic's tasks stay, without the epic. */
    HttpApiEndpoint.delete("delete", "/tasks/:taskId", {
      params: { taskId: TaskId },
      error: [NotFound, Forbidden]
    }),
    HttpApiEndpoint.post("watch", "/tasks/:taskId/watch", {
      params: { taskId: TaskId },
      success: WatchState,
      error: NotFound
    }),
    HttpApiEndpoint.delete("unwatch", "/tasks/:taskId/watch", {
      params: { taskId: TaskId },
      success: WatchState,
      error: NotFound
    })
  )
  .middleware(Authentication) {}
