import { User, UserId } from "@tasuki/domain/Auth"
import { Board } from "@tasuki/domain/Boards"
import { BoardId, LabelId, OrgId, StatusId, TaskId, TaskTypeId } from "@tasuki/domain/Ids"
import type { BoardPermission } from "@tasuki/domain/Permissions"
import { RoleRef, SystemRoleIds } from "@tasuki/domain/Roles"
import { Label, Status } from "@tasuki/domain/Statuses"
import { TaskDetail, TaskSummary } from "@tasuki/domain/Tasks"
import { TaskType } from "@tasuki/domain/TaskTypes"
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest"
import { CreateTaskForm, eligibleParents, orderVisibleTypes } from "./CreateTaskForm.tsx"
import { isRichTextEmpty } from "./RichTextEditor.tsx"

beforeAll(() => {
  // jsdom lacks ResizeObserver, which Radix UI primitives read on mount.
  if (typeof globalThis.ResizeObserver === "undefined") {
    globalThis.ResizeObserver = class ResizeObserver {
      observe() {}
      unobserve() {}
      disconnect() {}
    }
  }
})

const id = (n: number) => `01900000-0000-7000-8000-${String(n).padStart(12, "0")}`

const orgId = OrgId.make(id(1))
const boardId = BoardId.make(id(2))
const backlogId = StatusId.make(id(101))
const readyId = StatusId.make(id(102))

const epicTypeId = TaskTypeId.make(id(201))
const taskTypeId = TaskTypeId.make(id(202))
const bugTypeId = TaskTypeId.make(id(203))
const subtaskTypeId = TaskTypeId.make(id(204))
const hiddenTypeId = TaskTypeId.make(id(205))

const bookingsLabelId = LabelId.make(id(301))
const emailLabelId = LabelId.make(id(302))

const tom = new User({
  id: UserId.make(id(401)),
  email: "tom@example.com",
  name: "Tom",
  image: null
})
const priya = new User({
  id: UserId.make(id(402)),
  email: "priya@example.com",
  name: "Priya",
  image: null
})

const statuses = [
  new Status({ id: backlogId, name: "Backlog", category: "todo", color: "gray", position: 0 }),
  new Status({ id: readyId, name: "Ready", category: "todo", color: "blue", position: 1 })
]

const types = [
  new TaskType({
    id: epicTypeId,
    name: "Epic",
    level: "epic",
    icon: "epic",
    color: "violet",
    position: 0,
    hidden: false,
    childTypeIds: [taskTypeId] // Deliberately only allows Task, not Bug
  }),
  new TaskType({
    id: taskTypeId,
    name: "Task",
    level: "standard",
    icon: "task",
    color: "blue",
    position: 1,
    hidden: false,
    childTypeIds: [subtaskTypeId]
  }),
  new TaskType({
    id: bugTypeId,
    name: "Bug",
    level: "standard",
    icon: "bug",
    color: "red",
    position: 2,
    hidden: false,
    childTypeIds: []
  }),
  new TaskType({
    id: subtaskTypeId,
    name: "Subtask",
    level: "subtask",
    icon: "subtask",
    color: "gray",
    position: 3,
    hidden: false,
    childTypeIds: []
  }),
  new TaskType({
    id: hiddenTypeId,
    name: "Legacy",
    level: "standard",
    icon: "chore",
    color: "gray",
    position: 4,
    hidden: true,
    childTypeIds: []
  })
]

const labels = [
  new Label({ id: bookingsLabelId, name: "Bookings", color: "violet" }),
  new Label({ id: emailLabelId, name: "Email", color: "blue" })
]

const epicTask = new TaskSummary({
  id: TaskId.make(id(501)),
  boardId,
  key: "WEB-12",
  number: 12,
  typeId: epicTypeId,
  level: "epic",
  title: "Let passengers change bookings",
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
  updatedAt: new Date()
})

const standardTask = new TaskSummary({
  id: TaskId.make(id(502)),
  boardId,
  key: "WEB-15",
  number: 15,
  typeId: taskTypeId,
  level: "standard",
  title: "Checkout flow",
  statusId: readyId,
  priority: "high",
  dueDate: null,
  assignee: null,
  labelIds: [],
  parentId: null,
  position: "a1",
  childCount: 0,
  childrenDone: 0,
  createdAt: new Date(),
  updatedAt: new Date()
})

const makeBoard = (
  permissions: Array<BoardPermission> = ["board:view", "task:create", "task:assign"]
) =>
  new Board({
    id: boardId,
    orgId,
    name: "Website",
    key: "WEB",
    description: "",
    visibility: "org",
    defaultRole: new RoleRef({ id: SystemRoleIds.editor, name: "Editor" }),
    permissions,
    createdAt: new Date(),
    archivedAt: null
  })

const makeCreatedDetail = (number: number, title: string) =>
  new TaskDetail({
    id: TaskId.make(id(600 + number)),
    boardId,
    key: `WEB-${number}`,
    number,
    typeId: taskTypeId,
    level: "standard",
    title,
    statusId: backlogId,
    priority: "medium",
    dueDate: null,
    assignee: null,
    labelIds: [],
    parentId: null,
    position: "a2",
    childCount: 0,
    childrenDone: 0,
    createdAt: new Date(),
    updatedAt: new Date(),
    description: null,
    reporter: tom,
    parent: null,
    children: [],
    canEdit: true,
    watching: true,
    watcherCount: 1
  })

afterEach(cleanup)

describe("CreateTaskForm helpers", () => {
  it("orders visible types standard → epic → subtask and excludes hidden types", () => {
    const ordered = orderVisibleTypes(types)
    expect(ordered.map((t) => t.name)).toEqual(["Task", "Bug", "Epic", "Subtask"])
  })

  it("filters eligible parents by the board hierarchy", () => {
    const typeMap = new Map(types.map((t) => [t.id as string, t]))
    expect(eligibleParents([epicTask, standardTask], typeMap, taskTypeId)).toEqual([epicTask])
    expect(eligibleParents([epicTask, standardTask], typeMap, bugTypeId)).toEqual([])
    expect(eligibleParents([epicTask, standardTask], typeMap, subtaskTypeId)).toEqual([
      standardTask
    ])
    expect(eligibleParents([epicTask, standardTask], typeMap, epicTypeId)).toEqual([])
  })

  it("detects empty rich text documents", () => {
    expect(isRichTextEmpty(null)).toBe(true)
    expect(isRichTextEmpty({ type: "doc", content: [{ type: "paragraph" }] })).toBe(true)
    expect(
      isRichTextEmpty({
        type: "doc",
        content: [{ type: "paragraph", content: [{ type: "text", text: "Hello" }] }]
      })
    ).toBe(false)
  })
})

describe("<CreateTaskForm>", () => {
  it("submits title, due date, labels and reporter note, then calls onCreated", async () => {
    const onSubmit = vi.fn(async (input) => makeCreatedDetail(21, input.title))
    const onCreated = vi.fn()
    render(
      <CreateTaskForm
        board={makeBoard()}
        reporter={tom}
        statuses={statuses}
        types={types}
        labels={labels}
        tasks={[epicTask, standardTask]}
        people={[tom, priya]}
        pending={false}
        error={null}
        onSubmit={onSubmit}
        onCreateLabel={vi.fn()}
        onCancel={vi.fn()}
        onCreated={onCreated}
        onOpenTask={vi.fn()}
      />
    )

    expect(screen.getByText(/Reporter: Tom\./)).toBeTruthy()
    expect(screen.queryByRole("button", { name: "Legacy" })).toBeNull()

    const submitButton = screen.getByRole("button", { name: /Create task/ }) as HTMLButtonElement
    expect(submitButton.disabled).toBe(true)

    fireEvent.change(screen.getByLabelText("Title"), {
      target: { value: "  Add vehicle to booking  " }
    })
    fireEvent.change(screen.getByLabelText("Due date"), { target: { value: "2027-01-15" } })
    fireEvent.click(screen.getByRole("button", { name: "Bookings" }))

    expect(submitButton.disabled).toBe(false)
    fireEvent.click(submitButton)

    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1))
    expect(onSubmit).toHaveBeenCalledWith(
      {
        title: "Add vehicle to booking",
        typeId: taskTypeId,
        statusId: backlogId,
        priority: "medium",
        dueDate: "2027-01-15",
        labelIds: [bookingsLabelId]
      },
      []
    )
    await waitFor(() => expect(onCreated).toHaveBeenCalledTimes(1))
  })

  it("hides parent picker for epics and requires a parent task for subtasks", () => {
    render(
      <CreateTaskForm
        board={makeBoard()}
        reporter={tom}
        statuses={statuses}
        types={types}
        labels={labels}
        tasks={[epicTask, standardTask]}
        people={[tom, priya]}
        pending={false}
        error={null}
        onSubmit={vi.fn()}
        onCreateLabel={vi.fn()}
        onCancel={vi.fn()}
        onCreated={vi.fn()}
        onOpenTask={vi.fn()}
      />
    )

    const typeGroup = within(screen.getByRole("group", { name: "Task type" }))
    const sidebar = within(screen.getByRole("complementary", { name: "Task properties" }))

    // Standard task shows Epic picker
    expect(sidebar.getByLabelText("Epic")).toBeTruthy()

    // Epic hides parent picker
    fireEvent.click(typeGroup.getByRole("button", { name: "Epic" }))
    expect(sidebar.queryByLabelText("Epic")).toBeNull()
    expect(sidebar.queryByLabelText("Parent task")).toBeNull()

    // Subtask requires a parent task before submit is enabled
    fireEvent.change(screen.getByLabelText("Title"), { target: { value: "Check spaces" } })
    fireEvent.click(typeGroup.getByRole("button", { name: "Subtask" }))
    expect(sidebar.getByLabelText("Parent task")).toBeTruthy()
    const submitButton = screen.getByRole("button", { name: /Create task/ }) as HTMLButtonElement
    expect(submitButton.disabled).toBe(true)
  })

  it("stays on the page and clears title when 'Create another after this' is checked", async () => {
    const onSubmit = vi.fn(async (input) => makeCreatedDetail(22, input.title))
    const onCreated = vi.fn()
    const onOpenTask = vi.fn()
    render(
      <CreateTaskForm
        board={makeBoard()}
        reporter={tom}
        statuses={statuses}
        types={types}
        labels={labels}
        tasks={[epicTask, standardTask]}
        people={[tom, priya]}
        pending={false}
        error={null}
        onSubmit={onSubmit}
        onCreateLabel={vi.fn()}
        onCancel={vi.fn()}
        onCreated={onCreated}
        onOpenTask={onOpenTask}
      />
    )

    fireEvent.click(screen.getByRole("checkbox"))
    const titleInput = screen.getByLabelText("Title") as HTMLInputElement
    fireEvent.change(titleInput, { target: { value: "First task" } })
    fireEvent.click(screen.getByRole("button", { name: /Create task/ }))

    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1))
    expect(onCreated).not.toHaveBeenCalled()
    expect(titleInput.value).toBe("")

    const createdLink = await screen.findByRole("button", { name: "WEB-22" })
    fireEvent.click(createdLink)
    expect(onOpenTask).toHaveBeenCalledWith("WEB-22")
  })

  it("disables Assignee when user lacks task:assign", () => {
    render(
      <CreateTaskForm
        board={makeBoard(["board:view", "task:create"])}
        reporter={tom}
        statuses={statuses}
        types={types}
        labels={labels}
        tasks={[]}
        people={[tom, priya]}
        pending={false}
        error={null}
        onSubmit={vi.fn()}
        onCreateLabel={vi.fn()}
        onCancel={vi.fn()}
        onCreated={vi.fn()}
        onOpenTask={vi.fn()}
      />
    )

    const assignee = screen.getByLabelText("Assignee") as HTMLButtonElement
    expect(assignee.disabled).toBe(true)
    expect(screen.getByText("You don't have permission to assign tasks.")).toBeTruthy()
  })

  it("submits only once when Cmd+Enter is pressed inside the description editor", async () => {
    const onSubmit = vi.fn(async (input) => makeCreatedDetail(23, input.title))
    const onCreated = vi.fn()
    render(
      <CreateTaskForm
        board={makeBoard()}
        reporter={tom}
        statuses={statuses}
        types={types}
        labels={labels}
        tasks={[]}
        people={[tom, priya]}
        pending={false}
        error={null}
        onSubmit={onSubmit}
        onCreateLabel={vi.fn()}
        onCancel={vi.fn()}
        onCreated={onCreated}
        onOpenTask={vi.fn()}
      />
    )

    fireEvent.change(screen.getByLabelText("Title"), { target: { value: "Single task" } })
    const editor = screen.getByLabelText("Description")
    fireEvent.keyDown(editor, { key: "Enter", metaKey: true })

    await waitFor(() => expect(onCreated).toHaveBeenCalledTimes(1))
    expect(onSubmit).toHaveBeenCalledTimes(1)
  })

  it("shows a loading spinner and disables the submit button while pending", () => {
    render(
      <CreateTaskForm
        board={makeBoard()}
        reporter={tom}
        statuses={statuses}
        types={types}
        labels={labels}
        tasks={[]}
        people={[tom, priya]}
        pending={true}
        error={null}
        onSubmit={vi.fn()}
        onCreateLabel={vi.fn()}
        onCancel={vi.fn()}
        onCreated={vi.fn()}
        onOpenTask={vi.fn()}
      />
    )

    const submit = screen.getByRole("button", { name: "Creating…" }) as HTMLButtonElement
    expect(submit.disabled).toBe(true)
    expect(submit.getAttribute("aria-busy")).toBe("true")
    expect(submit.querySelector("svg.animate-spin")).toBeTruthy()
  })
})
