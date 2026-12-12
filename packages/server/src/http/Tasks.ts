import { TasukiApi } from "@tasuki/domain/Api"
import { Effect } from "effect"
import { HttpApiBuilder } from "effect/http-api"
import { Labels, Statuses } from "../services/Statuses.ts"
import { Tasks } from "../services/Tasks.ts"
import { TaskTypes } from "../services/TaskTypes.ts"

export const StatusesHandlers = HttpApiBuilder.group(
  TasukiApi,
  "statuses",
  Effect.fn(function* (handlers) {
    const statuses = yield* Statuses
    return handlers.handleAll({
      list: ({ params }) => statuses.list(params.boardId),
      create: ({ params, payload }) => statuses.create(params.boardId, payload),
      update: ({ params, payload }) => statuses.update(params.boardId, params.statusId, payload),
      reorder: ({ params, payload }) => statuses.reorder(params.boardId, payload.statusIds),
      delete: ({ params, query }) => statuses.delete(params.boardId, params.statusId, query.moveTo)
    })
  })
)

export const LabelsHandlers = HttpApiBuilder.group(
  TasukiApi,
  "labels",
  Effect.fn(function* (handlers) {
    const labels = yield* Labels
    return handlers.handleAll({
      list: ({ params }) => labels.list(params.boardId),
      create: ({ params, payload }) => labels.create(params.boardId, payload),
      update: ({ params, payload }) => labels.update(params.boardId, params.labelId, payload),
      delete: ({ params }) => labels.delete(params.boardId, params.labelId)
    })
  })
)

export const TaskTypesHandlers = HttpApiBuilder.group(
  TasukiApi,
  "taskTypes",
  Effect.fn(function* (handlers) {
    const types = yield* TaskTypes
    return handlers.handleAll({
      list: ({ params }) => types.list(params.boardId),
      create: ({ params, payload }) => types.create(params.boardId, payload),
      update: ({ params, payload }) => types.update(params.boardId, params.typeId, payload),
      setChildren: ({ params, payload }) =>
        types.setChildren(params.boardId, params.typeId, payload.childTypeIds),
      reorder: ({ params, payload }) => types.reorder(params.boardId, payload.typeIds),
      delete: ({ params, query }) => types.delete(params.boardId, params.typeId, query.moveTo)
    })
  })
)

export const TasksHandlers = HttpApiBuilder.group(
  TasukiApi,
  "tasks",
  Effect.fn(function* (handlers) {
    const tasks = yield* Tasks
    return handlers.handleAll({
      list: ({ params, query }) => tasks.list(params.boardId, query),
      create: ({ params, payload }) => tasks.create(params.boardId, payload),
      get: ({ params }) => tasks.get(params.taskId),
      getByNumber: ({ params }) => tasks.getByNumber(params.boardId, params.number),
      update: ({ params, payload }) => tasks.update(params.taskId, payload),
      move: ({ params, payload }) => tasks.move(params.taskId, payload),
      delete: ({ params }) => tasks.delete(params.taskId),
      watch: ({ params }) => tasks.watch(params.taskId),
      unwatch: ({ params }) => tasks.unwatch(params.taskId)
    })
  })
)

/** Handlers for statuses, labels, task types and tasks. */
export const TaskHandlers = [
  StatusesHandlers,
  LabelsHandlers,
  TaskTypesHandlers,
  TasksHandlers
] as const
