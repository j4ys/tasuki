import type { CurrentUser } from "@tasuki/domain/Auth"
import { Conflict, type Forbidden, NotFound, ValidationError } from "@tasuki/domain/Errors"
import type { BoardId, TaskTypeId } from "@tasuki/domain/Ids"
import type { Color } from "@tasuki/domain/Statuses"
import {
  type CreateTaskType,
  type TaskLevel,
  TaskType,
  type TaskTypeIcon,
  type UpdateTaskType
} from "@tasuki/domain/TaskTypes"
import { Context, Effect, Layer } from "effect"
import { SqlClient, type SqlError } from "effect/sql"
import { isUniqueViolation } from "../Database.ts"
import { Audit, diffFields } from "./Audit.ts"
import { Authz, type BoardAccess } from "./Authz.ts"

/** The types every new board starts with (migration 0007 gave existing boards the same). */
export const DefaultTaskTypes: ReadonlyArray<{
  readonly name: string
  readonly level: TaskLevel
  readonly icon: TaskTypeIcon
  readonly color: Color
}> = [
  { name: "Epic", level: "epic", icon: "epic", color: "violet" },
  { name: "Task", level: "standard", icon: "task", color: "blue" },
  { name: "Story", level: "standard", icon: "story", color: "green" },
  { name: "Bug", level: "standard", icon: "bug", color: "red" },
  { name: "Subtask", level: "subtask", icon: "subtask", color: "gray" }
]

/** The level a type's parents are at, and its children (none past the ends). */
const parentLevelOf: Partial<Record<TaskLevel, TaskLevel>> = {
  standard: "epic",
  subtask: "standard"
}
const childLevelOf: Partial<Record<TaskLevel, TaskLevel>> = {
  epic: "standard",
  standard: "subtask"
}

const levelNames: Record<TaskLevel, string> = {
  epic: "epic",
  standard: "standard",
  subtask: "subtask"
}

const failIfNameTaken = (name: string) => (error: SqlError.SqlError) =>
  isUniqueViolation(error)
    ? Effect.fail(new Conflict({ message: `This board already has a type called "${name}".` }))
    : Effect.die(error)

export class TaskTypes extends Context.Service<
  TaskTypes,
  {
    readonly list: (
      boardId: BoardId
    ) => Effect.Effect<ReadonlyArray<TaskType>, NotFound, CurrentUser>
    readonly create: (
      boardId: BoardId,
      input: CreateTaskType
    ) => Effect.Effect<TaskType, NotFound | Forbidden | Conflict, CurrentUser>
    readonly update: (
      boardId: BoardId,
      typeId: TaskTypeId,
      input: UpdateTaskType
    ) => Effect.Effect<TaskType, NotFound | Forbidden | Conflict, CurrentUser>
    /** Sets the types `typeId` can contain; they must be at the next level down. */
    readonly setChildren: (
      boardId: BoardId,
      typeId: TaskTypeId,
      childTypeIds: ReadonlyArray<TaskTypeId>
    ) => Effect.Effect<TaskType, NotFound | Forbidden | ValidationError, CurrentUser>
    readonly reorder: (
      boardId: BoardId,
      typeIds: ReadonlyArray<TaskTypeId>
    ) => Effect.Effect<ReadonlyArray<TaskType>, NotFound | Forbidden | ValidationError, CurrentUser>
    /** Deletes a type, moving its tasks (archived ones too) to `moveTo`, of the same level. */
    readonly delete: (
      boardId: BoardId,
      typeId: TaskTypeId,
      moveTo?: TaskTypeId
    ) => Effect.Effect<void, NotFound | Forbidden | Conflict, CurrentUser>
  }
>()("tasuki/server/TaskTypes") {
  static readonly layer = Layer.effect(
    TaskTypes,
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient
      const authz = yield* Authz
      const audit = yield* Audit

      const query = (boardId: BoardId) =>
        sql<TaskType>`
          SELECT t.id, t.name, t.level, t.icon, t.color, t.position, t.hidden,
                 ARRAY(SELECT c.child_type_id::text FROM task_type_children c
                       JOIN task_types ct ON ct.id = c.child_type_id
                       WHERE c.parent_type_id = t.id ORDER BY ct.position) AS child_type_ids
          FROM task_types t
          WHERE t.board_id = ${boardId} ORDER BY t.position, t.id
        `.pipe(
          Effect.orDie,
          Effect.map((rows) => rows.map((row) => new TaskType(row)))
        )

      const find = (boardId: BoardId, typeId: TaskTypeId) =>
        query(boardId).pipe(
          Effect.flatMap((all) => {
            const type = all.find((t) => t.id === typeId)
            return type
              ? Effect.succeed({ type, all })
              : Effect.fail(new NotFound({ message: "Task type not found" }))
          })
        )

      /** Each level needs a visible type, so tasks at that level can still be created. */
      const checkLevelKept = (
        all: ReadonlyArray<TaskType>,
        leaving: TaskType,
        message: (level: string) => string
      ) =>
        all.some((t) => t.id !== leaving.id && t.level === leaving.level && !t.hidden)
          ? Effect.void
          : Effect.fail(new Conflict({ message: message(levelNames[leaving.level]) }))

      const log = (
        access: BoardAccess,
        typeId: TaskTypeId,
        action: string,
        diff: Record<string, unknown>
      ) =>
        audit.log({
          orgId: access.orgId,
          boardId: access.boardId,
          actorId: access.userId,
          entityType: "task_type",
          entityId: typeId,
          action,
          diff
        })

      const list = Effect.fn("TaskTypes.list")(function* (boardId: BoardId) {
        yield* authz.boardAccess(boardId)
        return yield* query(boardId)
      })

      const create = Effect.fn("TaskTypes.create")(function* (
        boardId: BoardId,
        input: CreateTaskType
      ) {
        const access = yield* authz.requireBoard(boardId, "board:manage_types")
        const id = yield* sql
          .withTransaction(
            Effect.gen(function* () {
              const [row] = yield* sql<{ id: TaskTypeId }>`
                INSERT INTO task_types (board_id, name, level, icon, color, position)
                SELECT ${boardId}, ${input.name}, ${input.level}, ${input.icon}, ${input.color},
                       COALESCE(max(position), 0) + 1
                FROM task_types WHERE board_id = ${boardId}
                RETURNING id
              `
              if (!row) return yield* Effect.die("INSERT returned no row")
              // Fits in like the others: its neighbouring levels can contain it, and it them.
              yield* sql`
                INSERT INTO task_type_children (parent_type_id, child_type_id)
                SELECT p.id, ${row.id} FROM task_types p
                WHERE p.board_id = ${boardId} AND p.level = ${parentLevelOf[input.level] ?? ""}
              `
              yield* sql`
                INSERT INTO task_type_children (parent_type_id, child_type_id)
                SELECT ${row.id}, c.id FROM task_types c
                WHERE c.board_id = ${boardId} AND c.level = ${childLevelOf[input.level] ?? ""}
              `
              yield* log(access, row.id, "task_type.created", { ...input })
              return row.id
            })
          )
          .pipe(Effect.catchTag("SqlError", failIfNameTaken(input.name)))
        return (yield* find(boardId, id).pipe(Effect.orDie)).type
      })

      const update = Effect.fn("TaskTypes.update")(function* (
        boardId: BoardId,
        typeId: TaskTypeId,
        input: UpdateTaskType
      ) {
        const access = yield* authz.requireBoard(boardId, "board:manage_types")
        const { type, all } = yield* find(boardId, typeId)
        if (input.hidden === true && !type.hidden) {
          yield* checkLevelKept(
            all,
            type,
            (level) => `This is the board's only visible ${level} type, so it can't be hidden.`
          )
        }
        const diff = diffFields(
          { name: type.name, icon: type.icon, color: type.color, hidden: type.hidden },
          input
        )
        if (Object.keys(diff).length === 0) return type
        yield* sql
          .withTransaction(
            Effect.gen(function* () {
              yield* sql`
                UPDATE task_types SET
                  name = ${input.name ?? type.name},
                  icon = ${input.icon ?? type.icon},
                  color = ${input.color ?? type.color},
                  hidden = ${input.hidden ?? type.hidden}
                WHERE id = ${typeId}
              `
              yield* log(access, typeId, "task_type.updated", diff)
            })
          )
          .pipe(Effect.catchTag("SqlError", failIfNameTaken(input.name ?? type.name)))
        return (yield* find(boardId, typeId).pipe(Effect.orDie)).type
      })

      const setChildren = Effect.fn("TaskTypes.setChildren")(function* (
        boardId: BoardId,
        typeId: TaskTypeId,
        childTypeIds: ReadonlyArray<TaskTypeId>
      ) {
        const access = yield* authz.requireBoard(boardId, "board:manage_types")
        const { type, all } = yield* find(boardId, typeId)
        const wanted = [...new Set(childTypeIds)]
        const childLevel = childLevelOf[type.level]
        const children = wanted.map((id) => all.find((t) => t.id === id))
        if (children.some((child) => child === undefined || child.level !== childLevel)) {
          return yield* new ValidationError({
            message:
              childLevel === undefined
                ? `${type.name} is at the subtask level, so it can't contain other types.`
                : `${type.name} can only contain ${levelNames[childLevel]} types from this board.`
          })
        }
        const name = (id: TaskTypeId) => all.find((t) => t.id === id)?.name
        const added = wanted.filter((id) => !type.childTypeIds.includes(id))
        const removed = type.childTypeIds.filter((id) => !wanted.includes(id))
        if (added.length > 0 || removed.length > 0) {
          yield* sql
            .withTransaction(
              Effect.gen(function* () {
                yield* sql`DELETE FROM task_type_children WHERE parent_type_id = ${typeId}`
                for (const childId of wanted) {
                  yield* sql`
                    INSERT INTO task_type_children (parent_type_id, child_type_id)
                    VALUES (${typeId}, ${childId})
                  `
                }
                yield* log(access, typeId, "task_type.children_changed", {
                  added: added.map(name),
                  removed: removed.map(name)
                })
              })
            )
            .pipe(Effect.orDie)
        }
        return (yield* find(boardId, typeId).pipe(Effect.orDie)).type
      })

      const reorder = Effect.fn("TaskTypes.reorder")(function* (
        boardId: BoardId,
        typeIds: ReadonlyArray<TaskTypeId>
      ) {
        const access = yield* authz.requireBoard(boardId, "board:manage_types")
        const all = yield* query(boardId)
        const same =
          typeIds.length === all.length &&
          new Set(typeIds).size === all.length &&
          all.every((t) => typeIds.includes(t.id))
        if (!same) {
          return yield* new ValidationError({ message: "List every type of the board once." })
        }
        yield* sql
          .withTransaction(
            Effect.gen(function* () {
              for (const [index, id] of typeIds.entries()) {
                yield* sql`UPDATE task_types SET position = ${index + 1} WHERE id = ${id}`
              }
              yield* audit.log({
                orgId: access.orgId,
                boardId,
                actorId: access.userId,
                entityType: "board",
                entityId: boardId,
                action: "task_type.reordered",
                diff: { order: typeIds.map((id) => all.find((t) => t.id === id)?.name) }
              })
            })
          )
          .pipe(Effect.orDie)
        return yield* query(boardId)
      })

      const deleteType = Effect.fn("TaskTypes.delete")(function* (
        boardId: BoardId,
        typeId: TaskTypeId,
        moveTo?: TaskTypeId
      ) {
        const access = yield* authz.requireBoard(boardId, "board:manage_types")
        const { type, all } = yield* find(boardId, typeId)
        yield* checkLevelKept(
          all,
          type,
          (level) => `This is the board's only visible ${level} type, so it can't be deleted.`
        )
        const target = moveTo === undefined ? undefined : all.find((t) => t.id === moveTo)
        if (moveTo !== undefined && !target) {
          return yield* new NotFound({ message: "The type to move tasks to wasn't found." })
        }
        if (target && (target.id === typeId || target.level !== type.level)) {
          return yield* new Conflict({
            message: `Choose another ${levelNames[type.level]} type to move the tasks to.`
          })
        }

        yield* sql
          .withTransaction(
            Effect.gen(function* () {
              const [usage] = yield* sql<{ count: number }>`
                SELECT count(*)::int AS count FROM tasks WHERE type_id = ${typeId}
              `
              const count = usage?.count ?? 0
              if (count > 0 && !target) {
                return yield* new Conflict({
                  message: `${count} ${count === 1 ? "task is" : "tasks are"} ${type.name}. Choose a type to change them to.`
                })
              }
              if (target && count > 0) {
                yield* sql`
                  UPDATE tasks SET type_id = ${target.id}, updated_at = now() WHERE type_id = ${typeId}
                `
              }
              yield* sql`DELETE FROM task_types WHERE id = ${typeId}`
              yield* log(access, typeId, "task_type.deleted", {
                name: type.name,
                ...(target ? { movedTo: target.name, tasksMoved: count } : {})
              })
            })
          )
          .pipe(Effect.catchTag("SqlError", Effect.die))
      })

      return TaskTypes.of({ list, create, update, setChildren, reorder, delete: deleteType })
    })
  )
}
