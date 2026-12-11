import { type CurrentUser, User, type UserId } from "@tasuki/domain/Auth"
import { Forbidden, NotFound, ValidationError } from "@tasuki/domain/Errors"
import type { BoardId, LabelId, StatusId, TaskId, TaskTypeId } from "@tasuki/domain/Ids"
import type { StatusCategory } from "@tasuki/domain/Statuses"
import {
  type CreateTask,
  type MoveTask,
  type Priority,
  type RichText,
  TaskDetail,
  type TaskFilters,
  TaskRef,
  TaskSummary,
  type UpdateTask,
  WatchState
} from "@tasuki/domain/Tasks"
import type { TaskLevel } from "@tasuki/domain/TaskTypes"
import { Context, Effect, Layer, type Schema } from "effect"
import { SqlClient } from "effect/sql"
import { generateKeyBetween } from "fractional-indexing"
import { Audit } from "./Audit.ts"
import { Authz, type BoardAccess } from "./Authz.ts"
import { Notifications } from "./Notifications.ts"

type Filters = {
  readonly [K in keyof typeof TaskFilters]?: Schema.Schema.Type<(typeof TaskFilters)[K]>
}

interface TaskRow {
  readonly id: TaskId
  readonly boardId: BoardId
  readonly key: string
  readonly number: number
  readonly typeId: TaskTypeId
  readonly level: TaskLevel
  readonly title: string
  readonly statusId: StatusId
  readonly priority: Priority
  readonly dueDate: string | null
  readonly parentId: TaskId | null
  readonly position: string
  readonly createdAt: Date
  readonly updatedAt: Date
  readonly assigneeId: UserId | null
  readonly assigneeEmail: string | null
  readonly assigneeName: string | null
  readonly assigneeImage: string | null
  readonly labelIds: Array<LabelId>
  readonly childCount: number
  readonly childrenDone: number
}

interface DetailRow {
  readonly description: RichText | null
  readonly reporterId: UserId
  readonly reporterEmail: string
  readonly reporterName: string
  readonly reporterImage: string | null
  readonly parentKey: string | null
  readonly parentLevel: TaskLevel | null
  readonly parentTypeId: TaskTypeId | null
  readonly parentTitle: string | null
}

const summaryFields = (row: TaskRow) => ({
  id: row.id,
  boardId: row.boardId,
  key: row.key,
  number: row.number,
  typeId: row.typeId,
  level: row.level,
  title: row.title,
  statusId: row.statusId,
  priority: row.priority,
  dueDate: row.dueDate,
  assignee:
    row.assigneeId === null
      ? null
      : new User({
          id: row.assigneeId,
          email: row.assigneeEmail ?? "",
          name: row.assigneeName ?? "",
          image: row.assigneeImage
        }),
  labelIds: row.labelIds,
  parentId: row.parentId,
  position: row.position,
  childCount: row.childCount,
  childrenDone: row.childrenDone,
  createdAt: row.createdAt,
  updatedAt: row.updatedAt
})

const toSummary = (row: TaskRow) => new TaskSummary(summaryFields(row))

/** The level a parent must have for a task at this level (null = no parent allowed). */
const parentLevelFor: Record<TaskLevel, TaskLevel | null> = {
  epic: null,
  standard: "epic",
  subtask: "standard"
}
/** The level children of a task at this level must have (null = no children). */
const childLevelFor: Record<TaskLevel, TaskLevel | null> = {
  epic: "standard",
  standard: "subtask",
  subtask: null
}
const levelArticle: Record<TaskLevel, string> = {
  epic: "an epic",
  standard: "a standard task",
  subtask: "a subtask"
}

/** Whether the user may edit this task: `task:update`, or `task:update_own` as reporter or assignee. */
export const canEditTask = (
  access: Pick<BoardAccess, "permissions" | "userId">,
  task: { readonly reporterId: UserId; readonly assigneeId: UserId | null }
): boolean =>
  access.permissions.has("task:update") ||
  (access.permissions.has("task:update_own") &&
    (task.reporterId === access.userId || task.assigneeId === access.userId))

/** A position between two neighbours. Equal neighbours (a tie) share a position; ids break the tie. */
export const positionBetween = (before: string | null, after: string | null): string => {
  if (before !== null && after !== null && before >= after) return before
  return generateKeyBetween(before, after)
}

/** Escapes `%`, `_` and `\` for a LIKE pattern. */
const likePattern = (text: string) => `%${text.replace(/[\\%_]/g, (c) => `\\${c}`)}%`

export class Tasks extends Context.Service<
  Tasks,
  {
    readonly list: (
      boardId: BoardId,
      filters: Filters
    ) => Effect.Effect<ReadonlyArray<TaskSummary>, NotFound, CurrentUser>
    readonly get: (taskId: TaskId) => Effect.Effect<TaskDetail, NotFound, CurrentUser>
    readonly getByNumber: (
      boardId: BoardId,
      number: number
    ) => Effect.Effect<TaskDetail, NotFound, CurrentUser>
    readonly create: (
      boardId: BoardId,
      input: CreateTask
    ) => Effect.Effect<TaskDetail, NotFound | Forbidden | ValidationError, CurrentUser>
    readonly update: (
      taskId: TaskId,
      input: UpdateTask
    ) => Effect.Effect<TaskDetail, NotFound | Forbidden | ValidationError, CurrentUser>
    readonly move: (
      taskId: TaskId,
      input: MoveTask
    ) => Effect.Effect<TaskSummary, NotFound | Forbidden | ValidationError, CurrentUser>
    readonly delete: (taskId: TaskId) => Effect.Effect<void, NotFound | Forbidden, CurrentUser>
    readonly watch: (taskId: TaskId) => Effect.Effect<WatchState, NotFound, CurrentUser>
    readonly unwatch: (taskId: TaskId) => Effect.Effect<WatchState, NotFound, CurrentUser>
  }
>()("tasuki/server/Tasks") {
  static readonly layer = Layer.effect(
    Tasks,
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient
      const authz = yield* Authz
      const audit = yield* Audit
      const notifications = yield* Notifications

      const selectTasks = sql`
        SELECT t.id, t.board_id, b.key || '-' || t.number AS key, t.number, t.type_id, t.level,
               t.title,
               t.status_id, t.priority, to_char(t.due_date, 'YYYY-MM-DD') AS due_date,
               t.parent_id, t.position, t.created_at, t.updated_at,
               a.id AS assignee_id, a.email AS assignee_email, a.name AS assignee_name,
               a.image AS assignee_image,
               ARRAY(SELECT tl.label_id::text FROM task_labels tl JOIN labels l ON l.id = tl.label_id
                     WHERE tl.task_id = t.id ORDER BY lower(l.name)) AS label_ids,
               (SELECT count(*)::int FROM tasks c
                WHERE c.parent_id = t.id AND c.archived_at IS NULL) AS child_count,
               (SELECT count(*)::int FROM tasks c JOIN statuses cs ON cs.id = c.status_id
                WHERE c.parent_id = t.id AND c.archived_at IS NULL AND cs.category = 'done'
               ) AS children_done
        FROM tasks t
        JOIN boards b ON b.id = t.board_id
        JOIN statuses st ON st.id = t.status_id
        LEFT JOIN users a ON a.id = t.assignee_id
      `
      const columnOrder = sql`ORDER BY st.position, t.position, t.id`

      /** A live (not archived) task's board, so access can be checked before anything else. */
      const boardOf = (taskId: TaskId) =>
        sql<{ boardId: BoardId }>`
          SELECT board_id FROM tasks WHERE id = ${taskId} AND archived_at IS NULL
        `.pipe(
          Effect.orDie,
          Effect.flatMap(([row]) =>
            row
              ? Effect.succeed(row.boardId)
              : Effect.fail(new NotFound({ message: "Task not found" }))
          )
        )

      const loadTask = (taskId: TaskId) =>
        Effect.gen(function* () {
          const [row] = yield* sql<TaskRow & DetailRow & { reporterId: UserId }>`
            SELECT s.*, t.description,
                   r.id AS reporter_id, r.email AS reporter_email, r.name AS reporter_name,
                   r.image AS reporter_image,
                   pb.key || '-' || p.number AS parent_key, p.level AS parent_level,
                   p.type_id AS parent_type_id,
                   p.title AS parent_title
            FROM (${selectTasks} WHERE t.id = ${taskId}) s
            JOIN tasks t ON t.id = s.id
            JOIN users r ON r.id = t.reporter_id
            LEFT JOIN tasks p ON p.id = t.parent_id
            LEFT JOIN boards pb ON pb.id = p.board_id
          `.pipe(Effect.orDie)
          if (!row) return yield* new NotFound({ message: "Task not found" })
          return row
        })

      const watchState = (taskId: TaskId, userId: UserId) =>
        sql<{ watcherCount: number; watching: boolean }>`
          SELECT count(*)::int AS watcher_count,
                 bool_or(user_id = ${userId}) IS TRUE AS watching
          FROM task_watchers WHERE task_id = ${taskId}
        `.pipe(
          Effect.orDie,
          Effect.map(
            ([row]) =>
              new WatchState({
                watching: row?.watching ?? false,
                watcherCount: row?.watcherCount ?? 0
              })
          )
        )

      const detail = (access: BoardAccess, taskId: TaskId) =>
        Effect.gen(function* () {
          const row = yield* loadTask(taskId)
          const children = yield* sql<TaskRow>`
            ${selectTasks} WHERE t.parent_id = ${taskId} AND t.archived_at IS NULL ${columnOrder}
          `.pipe(Effect.orDie)
          const watchers = yield* watchState(taskId, access.userId)
          return new TaskDetail({
            ...summaryFields(row),
            description: row.description,
            reporter: new User({
              id: row.reporterId,
              email: row.reporterEmail,
              name: row.reporterName,
              image: row.reporterImage
            }),
            parent:
              row.parentId === null || row.parentKey === null
                ? null
                : new TaskRef({
                    id: row.parentId,
                    key: row.parentKey,
                    level: row.parentLevel ?? "standard",
                    typeId: row.parentTypeId ?? row.typeId,
                    title: row.parentTitle ?? ""
                  }),
            children: children.map(toSummary),
            canEdit: canEditTask(access, row),
            watching: watchers.watching,
            watcherCount: watchers.watcherCount
          })
        })

      /** The task's board access, plus the task. NotFound if the user can't see the board. */
      const access = (taskId: TaskId) =>
        Effect.gen(function* () {
          const boardId = yield* boardOf(taskId)
          const boardAccess = yield* authz.boardAccess(boardId)
          const task = yield* loadTask(taskId)
          return { boardAccess, task }
        })

      const requireEdit = (boardAccess: BoardAccess, task: TaskRow & { reporterId: UserId }) => {
        if (canEditTask(boardAccess, task)) return Effect.void
        return Effect.fail(
          new Forbidden({
            message:
              boardAccess.board.archivedAt !== null
                ? "This board is archived. Restore it first."
                : "You can't edit this task."
          })
        )
      }

      // --- Validation -------------------------------------------------------

      const statusesOf = (boardId: BoardId) =>
        sql<{ id: StatusId; name: string; category: StatusCategory }>`
          SELECT id, name, category FROM statuses WHERE board_id = ${boardId} ORDER BY position, id
        `.pipe(Effect.orDie)

      const checkStatus = (boardId: BoardId, statusId: StatusId) =>
        statusesOf(boardId).pipe(
          Effect.flatMap((all) => {
            const status = all.find((s) => s.id === statusId)
            return status
              ? Effect.succeed(status)
              : Effect.fail(new ValidationError({ message: "That status isn't on this board." }))
          })
        )

      const checkLabels = (boardId: BoardId, labelIds: ReadonlyArray<LabelId>) =>
        Effect.gen(function* () {
          const unique = [...new Set(labelIds)]
          if (unique.length === 0) return unique
          const rows = yield* sql<{ id: LabelId }>`
            SELECT id FROM labels WHERE board_id = ${boardId} AND id IN ${sql.in(unique)}
          `.pipe(Effect.orDie)
          if (rows.length !== unique.length) {
            return yield* new ValidationError({ message: "Some labels aren't on this board." })
          }
          return unique
        })

      /** Assignees need `task:assign` from the actor, and must themselves be able to see the board. */
      const checkAssignee = (boardAccess: BoardAccess, assigneeId: UserId) =>
        Effect.gen(function* () {
          if (!boardAccess.permissions.has("task:assign")) {
            return yield* new Forbidden({ message: "Missing permission: task:assign" })
          }
          yield* authz.boardAccessFor(boardAccess.boardId, assigneeId).pipe(
            Effect.mapError(
              () =>
                new ValidationError({
                  message: "That person can't see this board, so they can't be assigned."
                })
            )
          )
        })

      /** Whether the board lets a `parentTypeId` task contain a `childTypeId` task. */
      const canContain = (parentTypeId: TaskTypeId, childTypeId: TaskTypeId) =>
        sql`
          SELECT 1 FROM task_type_children
          WHERE parent_type_id = ${parentTypeId} AND child_type_id = ${childTypeId}
        `.pipe(
          Effect.orDie,
          Effect.map((rows) => rows.length > 0)
        )

      /**
       * Checks a task's place in the hierarchy: its parent (on this board, at
       * the right level, of a type allowed to contain this one) and, for an
       * existing task, that its children still fit.
       */
      const checkHierarchy = (
        boardId: BoardId,
        type: { readonly id: TaskTypeId; readonly level: TaskLevel },
        parentId: TaskId | null,
        taskId?: TaskId
      ) =>
        Effect.gen(function* () {
          const level = type.level
          const wanted = parentLevelFor[level]
          if (parentId !== null) {
            if (parentId === taskId) {
              return yield* new ValidationError({ message: "A task can't be its own parent." })
            }
            const [parent] = yield* sql<{ level: TaskLevel; typeId: TaskTypeId }>`
              SELECT level, type_id FROM tasks
              WHERE id = ${parentId} AND board_id = ${boardId} AND archived_at IS NULL
            `.pipe(Effect.orDie)
            if (!parent) {
              return yield* new ValidationError({ message: "The parent isn't on this board." })
            }
            if (wanted === null) {
              return yield* new ValidationError({ message: "Epics can't have a parent." })
            }
            if (parent.level !== wanted) {
              return yield* new ValidationError({
                message: `The parent of ${levelArticle[level]} must be ${levelArticle[wanted]}.`
              })
            }
            if (!(yield* canContain(parent.typeId, type.id))) {
              return yield* new ValidationError({
                message: `On this board, ${yield* typeName(parent.typeId)} can't contain ${yield* typeName(type.id)}.`
              })
            }
          } else if (level === "subtask") {
            return yield* new ValidationError({ message: "A subtask needs a parent task." })
          }
          if (taskId !== undefined) {
            const children = yield* sql<{ level: TaskLevel; typeId: TaskTypeId }>`
              SELECT DISTINCT level, type_id FROM tasks WHERE parent_id = ${taskId}
            `.pipe(Effect.orDie)
            const allowed = childLevelFor[level]
            if (children.some((child) => child.level !== allowed)) {
              return yield* new ValidationError({
                message:
                  allowed === null
                    ? "This task has children, so it can't become a subtask."
                    : `This task's children can't belong to ${levelArticle[level]}.`
              })
            }
            for (const child of children) {
              if (!(yield* canContain(type.id, child.typeId))) {
                return yield* new ValidationError({
                  message: `On this board, ${yield* typeName(type.id)} can't contain ${yield* typeName(child.typeId)}, and this task has one.`
                })
              }
            }
          }
        })

      /**
       * The type for a new or changed task: the one asked for (on this board and
       * not hidden), or the board's first visible type at `level` that the
       * parent's type (if any) can contain.
       */
      const resolveType = (
        boardId: BoardId,
        typeId: TaskTypeId | undefined,
        level: TaskLevel,
        parentTypeId?: TaskTypeId
      ) =>
        Effect.gen(function* () {
          const types = yield* sql<{
            id: TaskTypeId
            name: string
            level: TaskLevel
            hidden: boolean
          }>`
            SELECT id, name, level, hidden FROM task_types WHERE board_id = ${boardId}
            ORDER BY position, id
          `.pipe(Effect.orDie)
          if (typeId !== undefined) {
            const type = types.find((t) => t.id === typeId)
            if (!type)
              return yield* new ValidationError({ message: "That type isn't on this board." })
            if (type.hidden) {
              return yield* new ValidationError({
                message: `${type.name} isn't used on this board anymore.`
              })
            }
            return type
          }
          const allowed =
            parentTypeId === undefined
              ? undefined
              : new Set(
                  (yield* sql<{ childTypeId: TaskTypeId }>`
                    SELECT child_type_id FROM task_type_children WHERE parent_type_id = ${parentTypeId}
                  `.pipe(Effect.orDie)).map((row) => row.childTypeId)
                )
          const type = types.find(
            (t) => t.level === level && !t.hidden && (allowed === undefined || allowed.has(t.id))
          )
          if (!type) {
            if (parentTypeId !== undefined) {
              return yield* new ValidationError({
                message: `On this board, ${yield* typeName(parentTypeId)} can't contain anything at that level.`
              })
            }
            return yield* Effect.die(`board has no visible ${level} type`)
          }
          return type
        })

      const typeName = (typeId: TaskTypeId) =>
        sql<{ name: string }>`SELECT name FROM task_types WHERE id = ${typeId}`.pipe(
          Effect.orDie,
          Effect.map(([row]) => row?.name ?? null)
        )

      const lastPosition = (statusId: StatusId, exceptId?: TaskId) =>
        sql<{ position: string | null }>`
          SELECT max(position) AS position FROM tasks
          WHERE status_id = ${statusId} ${exceptId === undefined ? sql`` : sql`AND id <> ${exceptId}`}
        `.pipe(
          Effect.orDie,
          Effect.map(([row]) => row?.position ?? null)
        )

      const log = (
        boardAccess: BoardAccess,
        taskId: TaskId,
        action: string,
        diff: Record<string, unknown>
      ) =>
        audit.log({
          orgId: boardAccess.orgId,
          boardId: boardAccess.boardId,
          actorId: boardAccess.userId,
          entityType: "task",
          entityId: taskId,
          action,
          diff
        })

      // --- Operations -------------------------------------------------------

      const list = Effect.fn("Tasks.list")(function* (boardId: BoardId, filters: Filters) {
        yield* authz.boardAccess(boardId)
        const q = filters.q?.trim()
        const rows = yield* sql<TaskRow>`
          ${selectTasks}
          WHERE t.board_id = ${boardId} AND t.archived_at IS NULL
          ${filters.status === undefined ? sql`` : sql`AND t.status_id = ${filters.status}`}
          ${
            filters.assignee === undefined
              ? sql``
              : filters.assignee === "none"
                ? sql`AND t.assignee_id IS NULL`
                : sql`AND t.assignee_id = ${filters.assignee}`
          }
          ${
            filters.label === undefined
              ? sql``
              : sql`AND EXISTS (SELECT 1 FROM task_labels tl
                                WHERE tl.task_id = t.id AND tl.label_id = ${filters.label})`
          }
          ${filters.type === undefined ? sql`` : sql`AND t.type_id = ${filters.type}`}
          ${
            q
              ? sql`AND (t.title ILIKE ${likePattern(q)}
                         OR (b.key || '-' || t.number) ILIKE ${likePattern(q)})`
              : sql``
          }
          ${columnOrder}
        `.pipe(Effect.orDie)
        return rows.map(toSummary)
      })

      const get = Effect.fn("Tasks.get")(function* (taskId: TaskId) {
        const { boardAccess } = yield* access(taskId)
        return yield* detail(boardAccess, taskId)
      })

      const getByNumber = Effect.fn("Tasks.getByNumber")(function* (
        boardId: BoardId,
        number: number
      ) {
        const boardAccess = yield* authz.boardAccess(boardId)
        const [row] = yield* sql<{ id: TaskId }>`
          SELECT id FROM tasks
          WHERE board_id = ${boardId} AND number = ${number} AND archived_at IS NULL
        `.pipe(Effect.orDie)
        if (!row) return yield* new NotFound({ message: "Task not found" })
        return yield* detail(boardAccess, row.id)
      })

      const create = Effect.fn("Tasks.create")(function* (boardId: BoardId, input: CreateTask) {
        const boardAccess = yield* authz.requireBoard(boardId, "task:create")
        const statuses = yield* statusesOf(boardId)
        const status =
          input.statusId === undefined ? statuses[0] : yield* checkStatus(boardId, input.statusId)
        if (!status) return yield* Effect.die("board has no statuses")

        const parentId = input.parentId ?? null
        const [parent] =
          parentId === null
            ? []
            : yield* sql<{ level: TaskLevel; typeId: TaskTypeId }>`
                SELECT level, type_id FROM tasks WHERE id = ${parentId} AND board_id = ${boardId}
              `.pipe(Effect.orDie)
        // Without a type: a subtask under a standard task, otherwise a standard task,
        // of a type the parent can contain.
        const type = yield* resolveType(
          boardId,
          input.typeId,
          parent?.level === "standard" ? "subtask" : "standard",
          parent?.typeId
        )
        yield* checkHierarchy(boardId, type, parentId)
        if (input.assigneeId !== undefined) yield* checkAssignee(boardAccess, input.assigneeId)
        const labelIds = yield* checkLabels(boardId, input.labelIds ?? [])

        const taskId = yield* sql
          .withTransaction(
            Effect.gen(function* () {
              // Takes the next key number; the row lock serializes concurrent creates.
              const [counter] = yield* sql<{ number: number }>`
                UPDATE boards SET next_task_number = next_task_number + 1
                WHERE id = ${boardId}
                RETURNING next_task_number - 1 AS number
              `
              if (!counter) return yield* Effect.die("board disappeared")
              const position = positionBetween(yield* lastPosition(status.id), null)
              const [row] = yield* sql<{ id: TaskId }>`
                INSERT INTO tasks (board_id, number, type_id, level, parent_id, title, description,
                                   status_id, assignee_id, reporter_id, priority, due_date, position)
                VALUES (${boardId}, ${counter.number}, ${type.id}, ${type.level}, ${parentId},
                        ${input.title},
                        ${input.description === undefined ? null : JSON.stringify(input.description)}::jsonb,
                        ${status.id}, ${input.assigneeId ?? null}, ${boardAccess.userId},
                        ${input.priority ?? "medium"}, ${input.dueDate ?? null}, ${position})
                RETURNING id
              `
              if (!row) return yield* Effect.die("INSERT returned no row")
              for (const labelId of labelIds) {
                yield* sql`INSERT INTO task_labels (task_id, label_id) VALUES (${row.id}, ${labelId})`
              }
              // Reporter and initial assignee automatically watch the task.
              yield* sql`
                INSERT INTO task_watchers (task_id, user_id)
                VALUES (${row.id}, ${boardAccess.userId})
                ON CONFLICT DO NOTHING
              `
              if (input.assigneeId !== undefined) {
                yield* sql`
                  INSERT INTO task_watchers (task_id, user_id)
                  VALUES (${row.id}, ${input.assigneeId})
                  ON CONFLICT DO NOTHING
                `
                const [ctx] = yield* sql<{ orgSlug: string; boardKey: string; boardName: string }>`
                  SELECT o.slug AS org_slug, b.key AS board_key, b.name AS board_name
                  FROM boards b JOIN organizations o ON o.id = b.org_id
                  WHERE b.id = ${boardId}
                `
                if (ctx) {
                  yield* notifications.notify([
                    {
                      userId: input.assigneeId,
                      orgId: boardAccess.orgId,
                      kind: "assigned",
                      entityType: "task",
                      entityId: row.id,
                      actorId: boardAccess.userId,
                      payload: {
                        orgSlug: ctx.orgSlug,
                        boardKey: ctx.boardKey,
                        boardName: ctx.boardName,
                        taskKey: `${ctx.boardKey}-${counter.number}`,
                        taskTitle: input.title
                      }
                    }
                  ])
                }
              }
              yield* log(boardAccess, row.id, "task.created", {
                number: counter.number,
                title: input.title,
                type: type.name,
                status: status.name
              })
              return row.id
            })
          )
          .pipe(Effect.catchTag("SqlError", Effect.die))
        return yield* detail(boardAccess, taskId)
      })

      const update = Effect.fn("Tasks.update")(function* (taskId: TaskId, input: UpdateTask) {
        const { boardAccess, task } = yield* access(taskId)
        yield* requireEdit(boardAccess, task)
        const boardId = task.boardId

        const typeChanged = input.typeId !== undefined && input.typeId !== task.typeId
        const type = typeChanged
          ? yield* resolveType(boardId, input.typeId, task.level)
          : { id: task.typeId, level: task.level }
        const parentId = input.parentId === undefined ? task.parentId : input.parentId
        if (typeChanged || parentId !== task.parentId) {
          yield* checkHierarchy(boardId, type, parentId, taskId)
        }
        const assigneeChanged =
          input.assigneeId !== undefined && input.assigneeId !== task.assigneeId
        if (assigneeChanged) {
          if (input.assigneeId === null) {
            if (!boardAccess.permissions.has("task:assign")) {
              return yield* new Forbidden({ message: "Missing permission: task:assign" })
            }
          } else if (input.assigneeId !== undefined) {
            yield* checkAssignee(boardAccess, input.assigneeId)
          }
        }
        const labelIds =
          input.labelIds === undefined ? undefined : yield* checkLabels(boardId, input.labelIds)

        // What changed, for the activity log. Descriptions are logged as changed, not copied.
        const diff: Record<string, unknown> = {}
        const note = (field: string, from: unknown, to: unknown) => {
          if (to !== undefined && to !== from) diff[field] = { from, to }
        }
        note("title", task.title, input.title)
        if (typeChanged) {
          diff.type = { from: yield* typeName(task.typeId), to: yield* typeName(type.id) }
        }
        note("priority", task.priority, input.priority)
        note("dueDate", task.dueDate, input.dueDate)
        if (parentId !== task.parentId) {
          const [parent] =
            parentId === null
              ? []
              : yield* sql<{ key: string }>`
                  SELECT b.key || '-' || t.number AS key FROM tasks t JOIN boards b ON b.id = t.board_id
                  WHERE t.id = ${parentId}
                `.pipe(Effect.orDie)
          diff.parent = { from: task.parentKey, to: parent?.key ?? null }
        }
        if (assigneeChanged) {
          const [assignee] =
            input.assigneeId == null
              ? []
              : yield* sql<{
                  name: string
                }>`SELECT name FROM users WHERE id = ${input.assigneeId}`.pipe(Effect.orDie)
          diff.assignee = { from: task.assigneeName, to: assignee?.name ?? null }
        }
        if (labelIds !== undefined) {
          const added = labelIds.filter((id) => !task.labelIds.includes(id))
          const removed = task.labelIds.filter((id) => !labelIds.includes(id))
          if (added.length > 0 || removed.length > 0) diff.labels = { added, removed }
        }
        if (
          input.description !== undefined &&
          JSON.stringify(input.description) !== JSON.stringify(task.description)
        ) {
          diff.description = "changed"
        }
        if (Object.keys(diff).length === 0) return yield* detail(boardAccess, taskId)

        yield* sql
          .withTransaction(
            Effect.gen(function* () {
              yield* sql`
                UPDATE tasks SET
                  title = ${input.title ?? task.title},
                  type_id = ${type.id},
                  level = ${type.level},
                  parent_id = ${parentId},
                  assignee_id = ${input.assigneeId === undefined ? task.assigneeId : input.assigneeId},
                  priority = ${input.priority ?? task.priority},
                  due_date = ${input.dueDate === undefined ? task.dueDate : input.dueDate},
                  description = ${
                    input.description === undefined
                      ? sql`description`
                      : sql`${input.description === null ? null : JSON.stringify(input.description)}::jsonb`
                  },
                  updated_at = now()
                WHERE id = ${taskId}
              `
              if (labelIds !== undefined) {
                yield* sql`DELETE FROM task_labels WHERE task_id = ${taskId}`
                for (const labelId of labelIds) {
                  yield* sql`INSERT INTO task_labels (task_id, label_id) VALUES (${taskId}, ${labelId})`
                }
              }
              if (assigneeChanged && input.assigneeId != null) {
                yield* sql`
                  INSERT INTO task_watchers (task_id, user_id)
                  VALUES (${taskId}, ${input.assigneeId})
                  ON CONFLICT DO NOTHING
                `
                const [ctx] = yield* sql<{ orgSlug: string; boardKey: string; boardName: string }>`
                  SELECT o.slug AS org_slug, b.key AS board_key, b.name AS board_name
                  FROM boards b JOIN organizations o ON o.id = b.org_id
                  WHERE b.id = ${boardId}
                `
                if (ctx) {
                  yield* notifications.notify([
                    {
                      userId: input.assigneeId,
                      orgId: boardAccess.orgId,
                      kind: "assigned",
                      entityType: "task",
                      entityId: taskId,
                      actorId: boardAccess.userId,
                      payload: {
                        orgSlug: ctx.orgSlug,
                        boardKey: ctx.boardKey,
                        boardName: ctx.boardName,
                        taskKey: task.key,
                        taskTitle: input.title ?? task.title
                      }
                    }
                  ])
                }
              }
              yield* log(boardAccess, taskId, "task.updated", diff)
            })
          )
          .pipe(Effect.catchTag("SqlError", Effect.die))
        return yield* detail(boardAccess, taskId)
      })

      const move = Effect.fn("Tasks.move")(function* (taskId: TaskId, input: MoveTask) {
        const { boardAccess, task } = yield* access(taskId)
        yield* requireEdit(boardAccess, task)
        const status = yield* checkStatus(task.boardId, input.statusId)

        /** A neighbour in the target column (not the moving task itself). */
        const neighbour = (id: TaskId) =>
          sql<{ position: string }>`
            SELECT position FROM tasks
            WHERE id = ${id} AND status_id = ${status.id} AND id <> ${taskId} AND archived_at IS NULL
          `.pipe(
            Effect.orDie,
            Effect.flatMap(([row]) =>
              row
                ? Effect.succeed(row.position)
                : Effect.fail(
                    new ValidationError({ message: "The neighbouring task isn't in that column." })
                  )
            )
          )
        /** The closest position on one side of `position` in the target column. */
        const adjacent = (position: string, side: "before" | "after") =>
          sql<{ position: string }>`
            SELECT position FROM tasks
            WHERE status_id = ${status.id} AND id <> ${taskId} AND archived_at IS NULL
              AND ${side === "after" ? sql`position > ${position}` : sql`position < ${position}`}
            ORDER BY position ${side === "after" ? sql`ASC` : sql`DESC`}
            LIMIT 1
          `.pipe(
            Effect.orDie,
            Effect.map(([row]) => row?.position ?? null)
          )

        const position = yield* Effect.gen(function* () {
          if (input.after !== undefined) {
            const before = yield* neighbour(input.after)
            return positionBetween(before, yield* adjacent(before, "after"))
          }
          if (input.before !== undefined) {
            const after = yield* neighbour(input.before)
            return positionBetween(yield* adjacent(after, "before"), after)
          }
          return positionBetween(yield* lastPosition(status.id, taskId), null)
        })

        yield* sql
          .withTransaction(
            Effect.gen(function* () {
              yield* sql`
                UPDATE tasks SET status_id = ${status.id}, position = ${position}, updated_at = now()
                WHERE id = ${taskId}
              `
              // Reordering within a column isn't worth a log entry; changing column is.
              if (status.id !== task.statusId) {
                const [from] = yield* sql<{ name: string }>`
                  SELECT name FROM statuses WHERE id = ${task.statusId}
                `
                yield* log(boardAccess, taskId, "task.moved", {
                  status: { from: from?.name ?? null, to: status.name }
                })
              }
            })
          )
          .pipe(Effect.orDie)
        const [row] = yield* sql<TaskRow>`${selectTasks} WHERE t.id = ${taskId}`.pipe(Effect.orDie)
        if (!row) return yield* Effect.die("task disappeared")
        return toSummary(row)
      })

      const deleteTask = Effect.fn("Tasks.delete")(function* (taskId: TaskId) {
        const boardId = yield* boardOf(taskId)
        const boardAccess = yield* authz.requireBoard(boardId, "task:delete")
        const task = yield* loadTask(taskId)
        yield* sql
          .withTransaction(
            Effect.gen(function* () {
              // Subtasks go with their task. An epic's tasks stay (the FK clears their parent).
              const subtasks = yield* sql<{ id: TaskId }>`
                DELETE FROM tasks WHERE parent_id = ${taskId} AND level = 'subtask' RETURNING id
              `
              yield* sql`DELETE FROM tasks WHERE id = ${taskId}`
              yield* log(boardAccess, taskId, "task.deleted", {
                key: task.key,
                title: task.title,
                subtasksDeleted: subtasks.length
              })
            })
          )
          .pipe(Effect.orDie)
      })

      const watch = Effect.fn("Tasks.watch")(function* (taskId: TaskId) {
        const boardId = yield* boardOf(taskId)
        const boardAccess = yield* authz.boardAccess(boardId)
        yield* sql`
          INSERT INTO task_watchers (task_id, user_id)
          VALUES (${taskId}, ${boardAccess.userId})
          ON CONFLICT DO NOTHING
        `.pipe(Effect.orDie)
        return yield* watchState(taskId, boardAccess.userId)
      })

      const unwatch = Effect.fn("Tasks.unwatch")(function* (taskId: TaskId) {
        const boardId = yield* boardOf(taskId)
        const boardAccess = yield* authz.boardAccess(boardId)
        yield* sql`
          DELETE FROM task_watchers WHERE task_id = ${taskId} AND user_id = ${boardAccess.userId}
        `.pipe(Effect.orDie)
        return yield* watchState(taskId, boardAccess.userId)
      })

      return Tasks.of({
        list,
        get,
        getByNumber,
        create,
        update,
        move,
        delete: deleteTask,
        watch,
        unwatch
      })
    })
  )
}
