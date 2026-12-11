import { Schema } from "effect"
import { HttpApiEndpoint, HttpApiGroup } from "effect/http-api"
import { Authentication } from "./Auth.ts"
import { Conflict, Forbidden, NotFound, ValidationError } from "./Errors.ts"
import { BoardId, TaskTypeId } from "./Ids.ts"
import { Color } from "./Statuses.ts"

/**
 * Where a type sits in the hierarchy: epics hold standard tasks (Task, Story,
 * Bug, …), which hold subtasks. Everything stays on one board.
 */
export const TaskLevel = Schema.Literals(["epic", "standard", "subtask"])
export type TaskLevel = typeof TaskLevel.Type

/** Icons a type can use; the web app draws each one. */
export const TaskTypeIcons = [
  "epic",
  "task",
  "story",
  "bug",
  "subtask",
  "spike",
  "chore",
  "feature",
  "improvement",
  "question"
] as const
export const TaskTypeIcon = Schema.Literals(TaskTypeIcons)
export type TaskTypeIcon = typeof TaskTypeIcon.Type

const Name = Schema.String.check(
  Schema.isTrimmed({ message: "Remove leading and trailing spaces" }),
  Schema.isBetweenLength(1, 30, { message: "Must be 1 to 30 characters" })
)

/**
 * A kind of task on a board, like Story or Bug. The first visible type of
 * each level is the default for new tasks at that level.
 */
export class TaskType extends Schema.Class<TaskType>("TaskType")({
  id: TaskTypeId,
  name: Schema.String,
  level: TaskLevel,
  icon: TaskTypeIcon,
  color: Color,
  position: Schema.Int,
  /** Hidden types can't be chosen for new tasks; tasks that have one keep it. */
  hidden: Schema.Boolean,
  /** The types this one can contain, all at the next level down. */
  childTypeIds: Schema.Array(TaskTypeId)
}) {}

export const CreateTaskType = Schema.Struct({
  name: Name,
  level: TaskLevel,
  icon: TaskTypeIcon,
  color: Color
})
export type CreateTaskType = typeof CreateTaskType.Type

/** The level can't change: the type's tasks have their place in the hierarchy. */
export const UpdateTaskType = Schema.Struct({
  name: Schema.optional(Name),
  icon: Schema.optional(TaskTypeIcon),
  color: Schema.optional(Color),
  hidden: Schema.optional(Schema.Boolean)
})
export type UpdateTaskType = typeof UpdateTaskType.Type

/**
 * The types a type can contain (all at the next level down). Tasks already in
 * place keep their parent; new placements follow the rule.
 */
export const SetTaskTypeChildren = Schema.Struct({
  childTypeIds: Schema.Array(TaskTypeId)
})
export type SetTaskTypeChildren = typeof SetTaskTypeChildren.Type

export const ReorderTaskTypes = Schema.Struct({
  typeIds: Schema.Array(TaskTypeId)
})
export type ReorderTaskTypes = typeof ReorderTaskTypes.Type

/**
 * Each level keeps at least one visible type. Deleting a type that tasks use
 * needs `moveTo`, a type of the same level.
 */
export class TaskTypesApi extends HttpApiGroup.make("taskTypes")
  .add(
    HttpApiEndpoint.get("list", "/boards/:boardId/task-types", {
      params: { boardId: BoardId },
      success: Schema.Array(TaskType),
      error: NotFound
    }),
    HttpApiEndpoint.post("create", "/boards/:boardId/task-types", {
      params: { boardId: BoardId },
      payload: CreateTaskType,
      success: TaskType,
      error: [NotFound, Forbidden, Conflict]
    }),
    HttpApiEndpoint.patch("update", "/boards/:boardId/task-types/:typeId", {
      params: { boardId: BoardId, typeId: TaskTypeId },
      payload: UpdateTaskType,
      success: TaskType,
      error: [NotFound, Forbidden, Conflict]
    }),
    HttpApiEndpoint.put("setChildren", "/boards/:boardId/task-types/:typeId/children", {
      params: { boardId: BoardId, typeId: TaskTypeId },
      payload: SetTaskTypeChildren,
      success: TaskType,
      error: [NotFound, Forbidden, ValidationError]
    }),
    HttpApiEndpoint.put("reorder", "/boards/:boardId/task-types", {
      params: { boardId: BoardId },
      payload: ReorderTaskTypes,
      success: Schema.Array(TaskType),
      error: [NotFound, Forbidden, ValidationError]
    }),
    HttpApiEndpoint.delete("delete", "/boards/:boardId/task-types/:typeId", {
      params: { boardId: BoardId, typeId: TaskTypeId },
      query: { moveTo: Schema.optional(TaskTypeId) },
      error: [NotFound, Forbidden, Conflict]
    })
  )
  .middleware(Authentication) {}
