import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { User, UserId } from "@tasuki/domain/Auth"
import { Board } from "@tasuki/domain/Boards"
import { BoardId, OrgId, StatusId, TaskId, TaskTypeId } from "@tasuki/domain/Ids"
import { MyOrg } from "@tasuki/domain/Orgs"
import { RoleRef, SystemRoleIds } from "@tasuki/domain/Roles"
import { Status } from "@tasuki/domain/Statuses"
import { TaskDetail, TaskSummary } from "@tasuki/domain/Tasks"
import { TaskType } from "@tasuki/domain/TaskTypes"
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react"
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest"
import * as api from "../../lib/api.ts"
import { attachmentsQuery, commentsQuery } from "../../lib/collaboration.ts"
import {
  colorStyles,
  labelsQuery,
  statusesQuery,
  taskQuery,
  tasksQuery,
  taskTypesQuery
} from "../../lib/tasks.ts"
import { TaskCard } from "./TaskCard.tsx"
import { TaskDetailView } from "./TaskDetailView.tsx"
import { TaskList } from "./TaskList.tsx"

beforeAll(() => {
  if (typeof globalThis.ResizeObserver === "undefined") {
    globalThis.ResizeObserver = class ResizeObserver {
      observe() {}
      unobserve() {}
      disconnect() {}
    }
  }
})

const id = (n: number) => `01900000-0000-7000-8000-${String(n).padStart(12, "0")}`
const boardId = BoardId.make(id(1))
const backlogId = StatusId.make(id(10))

const taskType = new TaskType({
  id: TaskTypeId.make(id(20)),
  name: "Task",
  level: "standard",
  icon: "task",
  color: "blue",
  position: 1,
  hidden: false,
  childTypeIds: []
})

const bugType = new TaskType({
  id: TaskTypeId.make(id(21)),
  name: "Bug",
  level: "standard",
  icon: "bug",
  color: "red",
  position: 2,
  hidden: false,
  childTypeIds: []
})

const typeMap = new Map<string, TaskType>([
  [taskType.id, taskType],
  [bugType.id, bugType]
])

const makeTask = (number: number, type: TaskType, title: string) =>
  new TaskSummary({
    id: TaskId.make(id(100 + number)),
    boardId,
    key: `WEB-${number}`,
    number,
    typeId: type.id,
    level: type.level,
    title,
    statusId: backlogId,
    priority: "medium",
    dueDate: null,
    assignee: null,
    labelIds: [],
    parentId: null,
    position: `a${number}`,
    childCount: 0,
    childrenDone: 0,
    createdAt: new Date(),
    updatedAt: new Date()
  })

const statuses = [
  new Status({ id: backlogId, name: "Backlog", category: "todo", color: "gray", position: 0 })
]

afterEach(cleanup)

describe("TaskCard", () => {
  it("shows the task type icon (not text label) and color tint for plain Task and other types", () => {
    const task = makeTask(1, taskType, "Build homepage")
    render(
      <TaskCard
        task={task}
        types={typeMap}
        labels={new Map()}
        category="todo"
        style={{ transform: "translate3d(10px, 0, 0)" }}
        className="custom-overlay"
      />
    )

    const card = screen.getByRole("article", { name: "WEB-1 Build homepage" })
    expect(screen.getByRole("img", { name: "Task" })).toBeTruthy()
    expect(card.className).toContain("task-card-tinted")
    expect(card.className).toContain("custom-overlay")
    expect(card.style.getPropertyValue("--type-dot")).toBe(colorStyles.blue.dot)
    expect(card.style.transform).toBe("translate3d(10px, 0px, 0px)")
  })
})

describe("TaskList", () => {
  it("shows task type icons and color tint on every row", () => {
    const plain = makeTask(1, taskType, "Build homepage")
    const bug = makeTask(2, bugType, "Fix checkout crash")
    render(
      <TaskList
        statuses={statuses}
        tasks={[plain, bug]}
        types={typeMap}
        labels={new Map()}
        canCreate={false}
        onOpen={vi.fn()}
        onCreate={vi.fn()}
      />
    )

    expect(screen.getByRole("img", { name: "Task" })).toBeTruthy()
    expect(screen.getByRole("img", { name: "Bug" })).toBeTruthy()
    expect(screen.queryByText("Bug")).toBeNull()

    const plainRow = screen.getByText("Build homepage").closest("button")
    const bugRow = screen.getByText("Fix checkout crash").closest("button")
    expect(plainRow?.className).toContain("task-row-tinted")
    expect(plainRow?.style.getPropertyValue("--type-dot")).toBe(colorStyles.blue.dot)
    expect(bugRow?.className).toContain("task-row-tinted")
    expect(bugRow?.style.getPropertyValue("--type-dot")).toBe(colorStyles.red.dot)
  })
})

describe("TaskDetailView", () => {
  it("shows the task type badge and color tint in details view and on child rows", () => {
    const orgId = OrgId.make(id(2))
    const epicType = new TaskType({
      id: TaskTypeId.make(id(22)),
      name: "Epic",
      level: "epic",
      icon: "epic",
      color: "violet",
      position: 0,
      hidden: false,
      childTypeIds: [taskType.id, bugType.id]
    })
    const storyChild = makeTask(10, bugType, "Fix checkout crash")
    const reporter = new User({
      id: UserId.make(id(30)),
      email: "a@example.com",
      name: "Alice",
      image: null
    })
    const detail = new TaskDetail({
      id: TaskId.make(id(109)),
      boardId,
      key: "WEB-9",
      number: 9,
      typeId: epicType.id,
      level: "epic",
      title: "Automation epic",
      statusId: backlogId,
      priority: "medium",
      dueDate: null,
      assignee: null,
      labelIds: [],
      parentId: null,
      position: "a0",
      childCount: 1,
      childrenDone: 0,
      createdAt: new Date(),
      updatedAt: new Date(),
      description: null,
      reporter,
      parent: null,
      children: [storyChild],
      canEdit: true,
      watching: true,
      watcherCount: 1
    })
    const org = new MyOrg({
      id: orgId,
      name: "Acme",
      slug: "acme",
      role: new RoleRef({ id: SystemRoleIds.owner, name: "Owner" }),
      permissions: ["org:update"],
      createdAt: new Date()
    })
    const board = new Board({
      id: boardId,
      orgId,
      name: "Website",
      key: "WEB",
      description: "",
      visibility: "org",
      defaultRole: new RoleRef({ id: SystemRoleIds.editor, name: "Editor" }),
      permissions: ["board:view", "task:create", "task:update", "task:assign"],
      createdAt: new Date(),
      archivedAt: null
    })

    const queryClient = new QueryClient({
      defaultOptions: { queries: { staleTime: Number.POSITIVE_INFINITY, retry: false } }
    })
    queryClient.setQueryData(taskQuery(boardId, 9).queryKey, detail)
    queryClient.setQueryData(statusesQuery(boardId).queryKey, statuses)
    queryClient.setQueryData(labelsQuery(boardId).queryKey, [])
    queryClient.setQueryData(tasksQuery(boardId).queryKey, [storyChild])
    queryClient.setQueryData(taskTypesQuery(boardId).queryKey, [epicType, taskType, bugType])
    queryClient.setQueryData(["orgs", orgId, "members"], [])
    queryClient.setQueryData(commentsQuery(detail.id).queryKey, [])
    queryClient.setQueryData(attachmentsQuery(detail.id).queryKey, [])

    const { container } = render(
      <QueryClientProvider client={queryClient}>
        <TaskDetailView
          org={org}
          board={board}
          number={9}
          variant="page"
          onOpenTask={vi.fn()}
          onDeleted={vi.fn()}
        />
      </QueryClientProvider>
    )

    const detailRoot = container.querySelector(".task-detail-tinted") as HTMLElement | null
    expect(detailRoot).toBeTruthy()
    expect(detailRoot?.style.getPropertyValue("--type-dot")).toBe(colorStyles.violet.dot)
    // Header badge + TypePill both show Epic
    expect(screen.getAllByText("Epic").length).toBeGreaterThanOrEqual(2)
    // Child row shows Bug icon (without text badge) and red tint
    expect(screen.getByRole("img", { name: "Bug" })).toBeTruthy()
    expect(screen.queryByText("Bug")).toBeNull()
    const childRow = screen.getByText("Fix checkout crash").closest("button")
    expect(childRow?.className).toContain("task-row-tinted")
    expect(childRow?.style.getPropertyValue("--type-dot")).toBe(colorStyles.red.dot)
  })

  it("calls onDeleted and does not refetch the deleted task after deleting", async () => {
    const orgId = OrgId.make(id(2))
    const reporter = new User({
      id: UserId.make(id(30)),
      email: "a@example.com",
      name: "Alice",
      image: null
    })
    const detail = new TaskDetail({
      id: TaskId.make(id(109)),
      boardId,
      key: "WEB-9",
      number: 9,
      typeId: taskType.id,
      level: "standard",
      title: "Delete me",
      statusId: backlogId,
      priority: "medium",
      dueDate: null,
      assignee: null,
      labelIds: [],
      parentId: null,
      position: "a0",
      childCount: 0,
      childrenDone: 0,
      createdAt: new Date(),
      updatedAt: new Date(),
      description: null,
      reporter,
      parent: null,
      children: [],
      canEdit: true,
      watching: true,
      watcherCount: 1
    })
    const org = new MyOrg({
      id: orgId,
      name: "Acme",
      slug: "acme",
      role: new RoleRef({ id: SystemRoleIds.owner, name: "Owner" }),
      permissions: ["org:update"],
      createdAt: new Date()
    })
    const board = new Board({
      id: boardId,
      orgId,
      name: "Website",
      key: "WEB",
      description: "",
      visibility: "org",
      defaultRole: new RoleRef({ id: SystemRoleIds.editor, name: "Editor" }),
      permissions: ["board:view", "task:create", "task:update", "task:delete"],
      createdAt: new Date(),
      archivedAt: null
    })

    const getByNumberCalled = vi.fn()
    const spy = vi.spyOn(api, "callApi").mockImplementation(async (fn) => {
      const fakeClient = {
        tasks: {
          delete: () => "deleted",
          list: () => [],
          getByNumber: () => {
            getByNumberCalled()
            throw new Error("404 Not Found")
          }
        }
      }
      // Execute the selector against our fake client to see which endpoint is called.
      return (fn as unknown as (c: typeof fakeClient) => unknown)(fakeClient) as never
    })

    const queryClient = new QueryClient({
      defaultOptions: { queries: { staleTime: Number.POSITIVE_INFINITY, retry: false } }
    })
    queryClient.setQueryData(taskQuery(boardId, 9).queryKey, detail)
    queryClient.setQueryData(statusesQuery(boardId).queryKey, statuses)
    queryClient.setQueryData(labelsQuery(boardId).queryKey, [])
    queryClient.setQueryData(tasksQuery(boardId).queryKey, [])
    queryClient.setQueryData(taskTypesQuery(boardId).queryKey, [taskType, bugType])
    queryClient.setQueryData(["orgs", orgId, "members"], [])
    queryClient.setQueryData(commentsQuery(detail.id).queryKey, [])
    queryClient.setQueryData(attachmentsQuery(detail.id).queryKey, [])

    const onDeleted = vi.fn()
    try {
      render(
        <QueryClientProvider client={queryClient}>
          <TaskDetailView
            org={org}
            board={board}
            number={9}
            variant="page"
            onOpenTask={vi.fn()}
            onDeleted={onDeleted}
          />
        </QueryClientProvider>
      )

      // Open the More actions menu (Radix DropdownMenu opens on pointerDown or Enter/Space).
      fireEvent.pointerDown(screen.getByRole("button", { name: "More actions" }), { button: 0 })
      const deleteItem = await screen.findByRole("menuitem", { name: "Delete task" })
      fireEvent.click(deleteItem)

      const confirmButton = await screen.findByRole("button", { name: "Delete task" })
      fireEvent.click(confirmButton)

      await waitFor(() => expect(onDeleted).toHaveBeenCalledTimes(1))
      expect(getByNumberCalled).not.toHaveBeenCalled()
    } finally {
      spy.mockRestore()
    }
  })
})
