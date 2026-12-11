import type { CurrentUser } from "@tasuki/domain/Auth"
import { Conflict, Forbidden, NotFound, ValidationError } from "@tasuki/domain/Errors"
import type { BoardId, LabelId, StatusId } from "@tasuki/domain/Ids"
import {
  type Color,
  type CreateLabel,
  type CreateStatus,
  Label,
  Status,
  type StatusCategory,
  type UpdateLabel,
  type UpdateStatus
} from "@tasuki/domain/Statuses"
import { Context, Effect, Layer } from "effect"
import { SqlClient, type SqlError } from "effect/sql"
import { generateNKeysBetween } from "fractional-indexing"
import { isUniqueViolation } from "../Database.ts"
import { Audit, diffFields } from "./Audit.ts"
import { Authz, type BoardAccess } from "./Authz.ts"

/** The columns every new board starts with (migration 0006 gave existing boards the same). */
export const DefaultStatuses: ReadonlyArray<{
  readonly name: string
  readonly category: StatusCategory
  readonly color: Color
}> = [
  { name: "Backlog", category: "todo", color: "gray" },
  { name: "Ready", category: "todo", color: "blue" },
  { name: "In progress", category: "in_progress", color: "orange" },
  { name: "In review", category: "in_progress", color: "violet" },
  { name: "Done", category: "done", color: "green" }
]

const categoryNames: Record<StatusCategory, string> = {
  todo: "to do",
  in_progress: "in progress",
  done: "done"
}

const nameTaken = (kind: "status" | "label", name: string) =>
  new Conflict({ message: `This board already has a ${kind} called "${name}".` })

const failIfNameTaken = (kind: "status" | "label", name: string) => (error: SqlError.SqlError) =>
  isUniqueViolation(error) ? Effect.fail(nameTaken(kind, name)) : Effect.die(error)

export class Statuses extends Context.Service<
  Statuses,
  {
    readonly list: (boardId: BoardId) => Effect.Effect<ReadonlyArray<Status>, NotFound, CurrentUser>
    readonly create: (
      boardId: BoardId,
      input: CreateStatus
    ) => Effect.Effect<Status, NotFound | Forbidden | Conflict, CurrentUser>
    readonly update: (
      boardId: BoardId,
      statusId: StatusId,
      input: UpdateStatus
    ) => Effect.Effect<Status, NotFound | Forbidden | Conflict, CurrentUser>
    readonly reorder: (
      boardId: BoardId,
      statusIds: ReadonlyArray<StatusId>
    ) => Effect.Effect<ReadonlyArray<Status>, NotFound | Forbidden | ValidationError, CurrentUser>
    /** Deletes a status, moving its tasks (archived ones too) to the end of `moveTo`. */
    readonly delete: (
      boardId: BoardId,
      statusId: StatusId,
      moveTo?: StatusId
    ) => Effect.Effect<void, NotFound | Forbidden | Conflict, CurrentUser>
  }
>()("tasuki/server/Statuses") {
  static readonly layer = Layer.effect(
    Statuses,
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient
      const authz = yield* Authz
      const audit = yield* Audit

      const query = (boardId: BoardId) =>
        sql<Status>`
          SELECT id, name, category, color, position FROM statuses
          WHERE board_id = ${boardId} ORDER BY position, id
        `.pipe(
          Effect.orDie,
          Effect.map((rows) => rows.map((row) => new Status(row)))
        )

      const find = (boardId: BoardId, statusId: StatusId) =>
        query(boardId).pipe(
          Effect.flatMap((all) => {
            const status = all.find((s) => s.id === statusId)
            return status
              ? Effect.succeed({ status, all })
              : Effect.fail(new NotFound({ message: "Status not found" }))
          })
        )

      /** Each category must keep at least one status. */
      const checkCategoryKept = (
        all: ReadonlyArray<Status>,
        leaving: Status,
        message: (category: string) => string
      ) =>
        all.some((s) => s.id !== leaving.id && s.category === leaving.category)
          ? Effect.void
          : Effect.fail(new Conflict({ message: message(categoryNames[leaving.category]) }))

      const log = (
        access: BoardAccess,
        statusId: StatusId,
        action: string,
        diff?: Record<string, unknown>
      ) =>
        audit.log({
          orgId: access.orgId,
          boardId: access.boardId,
          actorId: access.userId,
          entityType: "status",
          entityId: statusId,
          action,
          ...(diff ? { diff } : {})
        })

      const list = Effect.fn("Statuses.list")(function* (boardId: BoardId) {
        yield* authz.boardAccess(boardId)
        return yield* query(boardId)
      })

      const create = Effect.fn("Statuses.create")(function* (
        boardId: BoardId,
        input: CreateStatus
      ) {
        const access = yield* authz.requireBoard(boardId, "board:manage_statuses")
        const id = yield* sql
          .withTransaction(
            Effect.gen(function* () {
              const [row] = yield* sql<{ id: StatusId }>`
                INSERT INTO statuses (board_id, name, category, color, position)
                SELECT ${boardId}, ${input.name}, ${input.category}, ${input.color},
                       COALESCE(max(position), 0) + 1
                FROM statuses WHERE board_id = ${boardId}
                RETURNING id
              `
              if (!row) return yield* Effect.die("INSERT returned no row")
              yield* log(access, row.id, "status.created", { ...input })
              return row.id
            })
          )
          .pipe(Effect.catchTag("SqlError", failIfNameTaken("status", input.name)))
        return (yield* find(boardId, id).pipe(Effect.orDie)).status
      })

      const update = Effect.fn("Statuses.update")(function* (
        boardId: BoardId,
        statusId: StatusId,
        input: UpdateStatus
      ) {
        const access = yield* authz.requireBoard(boardId, "board:manage_statuses")
        const { status, all } = yield* find(boardId, statusId)
        if (input.category !== undefined && input.category !== status.category) {
          yield* checkCategoryKept(
            all,
            status,
            (category) =>
              `This is the board's only "${category}" status, so its category can't change.`
          )
        }
        const diff = diffFields(
          { name: status.name, category: status.category, color: status.color },
          input
        )
        if (Object.keys(diff).length === 0) return status
        yield* sql
          .withTransaction(
            Effect.gen(function* () {
              yield* sql`
                UPDATE statuses SET
                  name = ${input.name ?? status.name},
                  category = ${input.category ?? status.category},
                  color = ${input.color ?? status.color}
                WHERE id = ${statusId}
              `
              yield* log(access, statusId, "status.updated", diff)
            })
          )
          .pipe(Effect.catchTag("SqlError", failIfNameTaken("status", input.name ?? status.name)))
        return (yield* find(boardId, statusId).pipe(Effect.orDie)).status
      })

      const reorder = Effect.fn("Statuses.reorder")(function* (
        boardId: BoardId,
        statusIds: ReadonlyArray<StatusId>
      ) {
        const access = yield* authz.requireBoard(boardId, "board:manage_statuses")
        const all = yield* query(boardId)
        const same =
          statusIds.length === all.length &&
          new Set(statusIds).size === all.length &&
          all.every((s) => statusIds.includes(s.id))
        if (!same) {
          return yield* new ValidationError({ message: "List every status of the board once." })
        }
        yield* sql
          .withTransaction(
            Effect.gen(function* () {
              for (const [index, id] of statusIds.entries()) {
                yield* sql`UPDATE statuses SET position = ${index + 1} WHERE id = ${id}`
              }
              yield* audit.log({
                orgId: access.orgId,
                boardId,
                actorId: access.userId,
                entityType: "board",
                entityId: boardId,
                action: "status.reordered",
                diff: {
                  order: statusIds.map((id) => all.find((s) => s.id === id)?.name)
                }
              })
            })
          )
          .pipe(Effect.orDie)
        return yield* query(boardId)
      })

      const deleteStatus = Effect.fn("Statuses.delete")(function* (
        boardId: BoardId,
        statusId: StatusId,
        moveTo?: StatusId
      ) {
        const access = yield* authz.requireBoard(boardId, "board:manage_statuses")
        const { status, all } = yield* find(boardId, statusId)
        yield* checkCategoryKept(
          all,
          status,
          (category) => `This is the board's only "${category}" status, so it can't be deleted.`
        )
        const target = moveTo === undefined ? undefined : all.find((s) => s.id === moveTo)
        if (moveTo !== undefined && !target) {
          return yield* new NotFound({ message: "The status to move tasks to wasn't found." })
        }
        if (target?.id === statusId) {
          return yield* new Conflict({ message: "Choose a different status to move the tasks to." })
        }

        yield* sql
          .withTransaction(
            Effect.gen(function* () {
              const tasks = yield* sql<{ id: string }>`
                SELECT id FROM tasks WHERE status_id = ${statusId}
                ORDER BY position, id FOR UPDATE
              `
              if (tasks.length > 0 && !target) {
                return yield* new Conflict({
                  message: `"${status.name}" has tasks. Choose a status to move them to.`
                })
              }
              if (target && tasks.length > 0) {
                // Keep their order, after the tasks already in the target column.
                const [last] = yield* sql<{ position: string | null }>`
                  SELECT max(position) AS position FROM tasks WHERE status_id = ${target.id}
                `
                const keys = generateNKeysBetween(last?.position ?? null, null, tasks.length)
                for (const [index, task] of tasks.entries()) {
                  yield* sql`
                    UPDATE tasks SET status_id = ${target.id}, position = ${keys[index] ?? ""},
                      updated_at = now()
                    WHERE id = ${task.id}
                  `
                }
              }
              yield* sql`DELETE FROM statuses WHERE id = ${statusId}`
              yield* log(access, statusId, "status.deleted", {
                name: status.name,
                ...(target ? { movedTo: target.name, tasksMoved: tasks.length } : {})
              })
            })
          )
          .pipe(Effect.catchTag("SqlError", Effect.die))
      })

      return Statuses.of({ list, create, update, reorder, delete: deleteStatus })
    })
  )
}

export class Labels extends Context.Service<
  Labels,
  {
    readonly list: (boardId: BoardId) => Effect.Effect<ReadonlyArray<Label>, NotFound, CurrentUser>
    readonly create: (
      boardId: BoardId,
      input: CreateLabel
    ) => Effect.Effect<Label, NotFound | Forbidden | Conflict, CurrentUser>
    readonly update: (
      boardId: BoardId,
      labelId: LabelId,
      input: UpdateLabel
    ) => Effect.Effect<Label, NotFound | Forbidden | Conflict, CurrentUser>
    readonly delete: (
      boardId: BoardId,
      labelId: LabelId
    ) => Effect.Effect<void, NotFound | Forbidden, CurrentUser>
  }
>()("tasuki/server/Labels") {
  static readonly layer = Layer.effect(
    Labels,
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient
      const authz = yield* Authz
      const audit = yield* Audit

      const query = (boardId: BoardId, labelId?: LabelId) =>
        sql<Label>`
          SELECT id, name, color FROM labels WHERE board_id = ${boardId}
          ${labelId === undefined ? sql`` : sql`AND id = ${labelId}`}
          ORDER BY lower(name), id
        `.pipe(
          Effect.orDie,
          Effect.map((rows) => rows.map((row) => new Label(row)))
        )

      const find = (boardId: BoardId, labelId: LabelId) =>
        query(boardId, labelId).pipe(
          Effect.flatMap(([label]) =>
            label
              ? Effect.succeed(label)
              : Effect.fail(new NotFound({ message: "Label not found" }))
          )
        )

      const log = (
        access: BoardAccess,
        labelId: LabelId,
        action: string,
        diff: Record<string, unknown>
      ) =>
        audit.log({
          orgId: access.orgId,
          boardId: access.boardId,
          actorId: access.userId,
          entityType: "label",
          entityId: labelId,
          action,
          diff
        })

      const list = Effect.fn("Labels.list")(function* (boardId: BoardId) {
        yield* authz.boardAccess(boardId)
        return yield* query(boardId)
      })

      const create = Effect.fn("Labels.create")(function* (boardId: BoardId, input: CreateLabel) {
        const access = yield* authz.boardAccess(boardId)
        const canTag = (
          ["task:create", "task:update", "task:update_own", "board:update"] as const
        ).some((permission) => access.permissions.has(permission))
        if (!canTag) return yield* new Forbidden({ message: "Missing permission: task:update" })
        const id = yield* sql
          .withTransaction(
            Effect.gen(function* () {
              const [row] = yield* sql<{ id: LabelId }>`
                INSERT INTO labels (board_id, name, color)
                VALUES (${boardId}, ${input.name}, ${input.color})
                RETURNING id
              `
              if (!row) return yield* Effect.die("INSERT returned no row")
              yield* log(access, row.id, "label.created", { ...input })
              return row.id
            })
          )
          .pipe(Effect.catchTag("SqlError", failIfNameTaken("label", input.name)))
        return yield* find(boardId, id).pipe(Effect.orDie)
      })

      const update = Effect.fn("Labels.update")(function* (
        boardId: BoardId,
        labelId: LabelId,
        input: UpdateLabel
      ) {
        const access = yield* authz.requireBoard(boardId, "board:update")
        const label = yield* find(boardId, labelId)
        const diff = diffFields({ name: label.name, color: label.color }, input)
        if (Object.keys(diff).length === 0) return label
        yield* sql
          .withTransaction(
            Effect.gen(function* () {
              yield* sql`
                UPDATE labels SET name = ${input.name ?? label.name}, color = ${input.color ?? label.color}
                WHERE id = ${labelId}
              `
              yield* log(access, labelId, "label.updated", diff)
            })
          )
          .pipe(Effect.catchTag("SqlError", failIfNameTaken("label", input.name ?? label.name)))
        return yield* find(boardId, labelId).pipe(Effect.orDie)
      })

      const deleteLabel = Effect.fn("Labels.delete")(function* (
        boardId: BoardId,
        labelId: LabelId
      ) {
        const access = yield* authz.requireBoard(boardId, "board:update")
        const label = yield* find(boardId, labelId)
        yield* sql
          .withTransaction(
            Effect.gen(function* () {
              yield* sql`DELETE FROM labels WHERE id = ${labelId}`
              yield* log(access, labelId, "label.deleted", { name: label.name })
            })
          )
          .pipe(Effect.orDie)
      })

      return Labels.of({ list, create, update, delete: deleteLabel })
    })
  )
}
