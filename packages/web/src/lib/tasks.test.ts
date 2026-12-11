import { User, UserId } from "@tasuki/domain/Auth"
import { BoardId, LabelId, StatusId, TaskId, TaskTypeId } from "@tasuki/domain/Ids"
import { TaskSummary } from "@tasuki/domain/Tasks"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { dropTarget, dueInfo, matchesFilters, parseTaskKey } from "./tasks.ts"
import { placeTask } from "./useTaskActions.ts"

const id = (n: number) => `01900000-0000-7000-8000-${String(n).padStart(12, "0")}`
const todo = StatusId.make(id(101))
const doing = StatusId.make(id(102))
const taskType = TaskTypeId.make(id(401))
const epicType = TaskTypeId.make(id(402))
const alice = new User({
  id: UserId.make(id(201)),
  email: "a@example.com",
  name: "Alice",
  image: null
})

const task = (
  n: number,
  statusId = todo,
  extra: Partial<ConstructorParameters<typeof TaskSummary>[0]> = {}
) =>
  new TaskSummary({
    id: TaskId.make(id(n)),
    boardId: BoardId.make(id(1)),
    key: `WEB-${n}`,
    number: n,
    typeId: taskType,
    level: "standard",
    title: `Task ${n}`,
    statusId,
    priority: "medium",
    dueDate: null,
    assignee: null,
    labelIds: [],
    parentId: null,
    position: `a${n}`,
    childCount: 0,
    childrenDone: 0,
    createdAt: new Date(),
    updatedAt: new Date(),
    ...extra
  })

describe("parseTaskKey", () => {
  it("splits a key into board key and number", () => {
    expect(parseTaskKey("WEB-42")).toEqual({ boardKey: "WEB", number: 42 })
    expect(parseTaskKey("web-7")).toEqual({ boardKey: "web", number: 7 })
  })

  it("rejects anything else", () => {
    for (const key of ["WEB", "WEB-", "WEB-0", "W-1", "1WEB-1", "WEB-1-2", "WEB-01"]) {
      expect(parseTaskKey(key), key).toBeNull()
    }
  })
})

describe("dueInfo", () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date(2026, 11, 12, 15, 0))
  })
  afterEach(() => vi.useRealTimers())

  it("marks past dates overdue unless the task is done", () => {
    expect(dueInfo("2026-12-11", "in_progress").overdue).toBe(true)
    expect(dueInfo("2026-12-11", "in_progress").text).toMatch(/^Overdue, /)
    expect(dueInfo("2026-12-11", "done").overdue).toBe(false)
    expect(dueInfo("2026-12-12", "todo").overdue).toBe(false)
  })

  it("shows the year only for other years", () => {
    expect(dueInfo("2026-12-18", "todo").text).not.toMatch(/2026/)
    expect(dueInfo("2027-01-08", "todo").text).toMatch(/2027/)
  })
})

describe("matchesFilters", () => {
  const label = LabelId.make(id(301))
  const assigned = task(1, todo, { assignee: alice, labelIds: [label], title: "Refund fails" })
  const epic = task(2, doing, { typeId: epicType, level: "epic", title: "Bookings" })

  it("matches text in the key or title, ignoring case", () => {
    expect(matchesFilters(assigned, { q: "refund" })).toBe(true)
    expect(matchesFilters(epic, { q: "web-2" })).toBe(true)
    expect(matchesFilters(epic, { q: "refund" })).toBe(false)
  })

  it("matches status, assignee (or unassigned), label and type", () => {
    expect(matchesFilters(assigned, { status: todo })).toBe(true)
    expect(matchesFilters(epic, { status: todo })).toBe(false)
    expect(matchesFilters(assigned, { assignee: alice.id })).toBe(true)
    expect(matchesFilters(assigned, { assignee: "none" })).toBe(false)
    expect(matchesFilters(epic, { assignee: "none" })).toBe(true)
    expect(matchesFilters(assigned, { label })).toBe(true)
    expect(matchesFilters(epic, { label })).toBe(false)
    expect(matchesFilters(epic, { type: epicType })).toBe(true)
    expect(matchesFilters(assigned, { type: epicType, q: "refund" })).toBe(false)
  })
})

describe("dropTarget", () => {
  it("goes after the card above, or before the card below at the top", () => {
    expect(dropTarget(["a", "b", "c"], 1)).toEqual({ after: "a" })
    expect(dropTarget(["b", "a", "c"], 0)).toEqual({ before: "a" })
    expect(dropTarget(["a"], 0)).toEqual({})
  })
})

describe("placeTask", () => {
  const [one, two, three, four] = [task(1), task(2), task(3), task(4, doing)]
  const tasks = [one, two, three, four]
  const order = (list: ReturnType<typeof placeTask>) =>
    list.map((t) => `${t.number}:${t.statusId === todo ? "todo" : "doing"}`)

  it("moves a card within its column", () => {
    expect(order(placeTask(tasks, { taskId: three.id, statusId: todo, before: one.id }))).toEqual([
      "3:todo",
      "1:todo",
      "2:todo",
      "4:doing"
    ])
  })

  it("moves a card to another column, after a card or at the end", () => {
    expect(order(placeTask(tasks, { taskId: one.id, statusId: doing, after: four.id }))).toEqual([
      "2:todo",
      "3:todo",
      "4:doing",
      "1:doing"
    ])
    expect(order(placeTask(tasks, { taskId: four.id, statusId: todo }))).toEqual([
      "1:todo",
      "2:todo",
      "3:todo",
      "4:todo"
    ])
  })
})
