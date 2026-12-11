import { TasukiApi } from "@tasuki/domain/Api"
import { Effect } from "effect"
import { HttpApiBuilder } from "effect/http-api"
import { BoardMembers } from "../services/BoardMembers.ts"
import { Boards } from "../services/Boards.ts"

export const BoardsHandlers = HttpApiBuilder.group(
  TasukiApi,
  "boards",
  Effect.fn(function* (handlers) {
    const boards = yield* Boards
    return handlers.handleAll({
      list: ({ params, query }) => boards.list(params.orgId, query.status),
      create: ({ params, payload }) => boards.create(params.orgId, payload),
      get: ({ params }) => boards.get(params.boardId),
      getByKey: ({ params }) => boards.getByKey(params.orgId, params.key),
      update: ({ params, payload }) => boards.update(params.boardId, payload),
      archive: ({ params }) => boards.archive(params.boardId),
      restore: ({ params }) => boards.restore(params.boardId)
    })
  })
)

export const BoardMembersHandlers = HttpApiBuilder.group(
  TasukiApi,
  "boardMembers",
  Effect.fn(function* (handlers) {
    const members = yield* BoardMembers
    return handlers.handleAll({
      list: ({ params }) => members.list(params.boardId),
      add: ({ params, payload }) => members.add(params.boardId, payload),
      changeRole: ({ params, payload }) =>
        members.changeRole(params.boardId, params.userId, payload.roleId),
      remove: ({ params }) => members.remove(params.boardId, params.userId)
    })
  })
)

/** Handlers for all board-related groups. */
export const BoardHandlers = [BoardsHandlers, BoardMembersHandlers] as const
