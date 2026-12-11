import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import type { User } from "@tasuki/domain/Auth"
import type { Board } from "@tasuki/domain/Boards"
import type { StatusId, TaskId } from "@tasuki/domain/Ids"
import type { MyOrg } from "@tasuki/domain/Orgs"
import { SystemRoleIds } from "@tasuki/domain/Roles"
import type { CreateTask, TaskDetail, TaskSummary, UpdateTask } from "@tasuki/domain/Tasks"
import { callApi } from "./api.ts"
import { boardMembersQuery } from "./boards.ts"
import { membersQuery } from "./orgs.ts"
import { boardTasksKey, tasksQuery } from "./tasks.ts"

/** Creating, updating, moving and deleting tasks on one board, keeping the caches in step. */
export function useTaskActions(board: Board) {
  const queryClient = useQueryClient()
  const listKey = tasksQuery(board.id).queryKey
  const refresh = () => queryClient.invalidateQueries({ queryKey: boardTasksKey(board.id) })

  const create = useMutation({
    mutationFn: (input: CreateTask) =>
      callApi((client) => client.tasks.create({ params: { boardId: board.id }, payload: input })),
    onSuccess: refresh
  })

  const update = useMutation({
    mutationFn: (input: { readonly taskId: TaskId; readonly changes: UpdateTask }) =>
      callApi((client) =>
        client.tasks.update({ params: { taskId: input.taskId }, payload: input.changes })
      ),
    onSuccess: async (task: TaskDetail) => {
      queryClient.setQueryData(["boards", board.id, "tasks", "number", task.number], task)
      await refresh()
    }
  })

  /**
   * Moves a task to a column, after or before another task. The board shows
   * the move at once; if the server refuses, the board goes back.
   */
  const move = useMutation({
    mutationFn: (input: {
      readonly taskId: TaskId
      readonly statusId: StatusId
      readonly after?: TaskId
      readonly before?: TaskId
    }) =>
      callApi((client) =>
        client.tasks.move({
          params: { taskId: input.taskId },
          payload: {
            statusId: input.statusId,
            ...(input.after ? { after: input.after } : {}),
            ...(input.before ? { before: input.before } : {})
          }
        })
      ),
    onMutate: async (input) => {
      await queryClient.cancelQueries({ queryKey: listKey })
      const previous = queryClient.getQueryData<ReadonlyArray<TaskSummary>>(listKey)
      if (previous) queryClient.setQueryData(listKey, placeTask(previous, input))
      return { previous }
    },
    onError: (_error, _input, context) => {
      if (context?.previous) queryClient.setQueryData(listKey, context.previous)
    },
    onSettled: refresh
  })

  const remove = useMutation({
    mutationFn: (taskId: TaskId) =>
      callApi((client) => client.tasks.delete({ params: { taskId } })),
    onSuccess: async () => {
      // Mark cached task details stale without refetching the deleted task itself (which would 404).
      await queryClient.invalidateQueries({
        queryKey: ["boards", board.id, "tasks", "number"],
        refetchType: "none"
      })
      await queryClient.invalidateQueries({ queryKey: listKey })
    }
  })

  return { create, update, move, remove }
}

/** The board's tasks with one moved, the way the server will order them. */
export const placeTask = (
  tasks: ReadonlyArray<TaskSummary>,
  move: {
    readonly taskId: TaskId
    readonly statusId: StatusId
    readonly after?: TaskId
    readonly before?: TaskId
  }
): ReadonlyArray<TaskSummary> => {
  const task = tasks.find((t) => t.id === move.taskId)
  if (!task) return tasks
  const rest = tasks.filter((t) => t.id !== move.taskId)
  const moved = { ...task, statusId: move.statusId } as TaskSummary
  const anchor = move.after ?? move.before
  let index = anchor === undefined ? -1 : rest.findIndex((t) => t.id === anchor)
  if (index === -1) {
    // At the end of the column: after its last task, or where the column would start.
    const last = rest.findLastIndex((t) => t.statusId === move.statusId)
    index = last === -1 ? rest.length : last + 1
  } else if (move.after !== undefined) {
    index += 1
  }
  return [...rest.slice(0, index), moved, ...rest.slice(index)]
}

/**
 * People a task on this board can be assigned to: everyone who can see it.
 * That's every org member for an org-visible board, otherwise its members
 * plus the org's owners and admins. The server checks again.
 */
export function useAssignableUsers(org: MyOrg, board: Board): ReadonlyArray<User> {
  const orgMembers = useQuery(membersQuery(org.id))
  const boardMembers = useQuery({
    ...boardMembersQuery(board.id),
    enabled: board.visibility === "private"
  })
  const members = orgMembers.data ?? []
  if (board.visibility === "org") return members.map((m) => m.user)
  const onBoard = new Set((boardMembers.data ?? []).map((m) => m.user.id))
  return members
    .filter(
      (m) =>
        onBoard.has(m.user.id) ||
        m.role.id === SystemRoleIds.owner ||
        m.role.id === SystemRoleIds.admin
    )
    .map((m) => m.user)
}
