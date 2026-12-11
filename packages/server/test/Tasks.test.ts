import { assert, describe, it, layer } from "@effect/vitest"
import type { Board } from "@tasuki/domain/Boards"
import type { TaskId, TaskTypeId } from "@tasuki/domain/Ids"
import type { Role } from "@tasuki/domain/Roles"
import { SystemRoleIds } from "@tasuki/domain/Roles"
import type { Status } from "@tasuki/domain/Statuses"
import { DueDate } from "@tasuki/domain/Tasks"
import { Effect, Exit, Schema } from "effect"
import { SqlClient } from "effect/sql"
import { positionBetween } from "../src/services/Tasks.ts"
import {
  addMember,
  createUser,
  makeClient,
  ownerWithOrg,
  signInAs,
  TestApp
} from "./support/TestApp.ts"

describe("DueDate", () => {
  it("accepts real calendar dates only", () => {
    const valid = (date: string) => Exit.isSuccess(Schema.decodeUnknownExit(DueDate)(date))
    assert.isTrue(valid("2027-01-31"))
    assert.isTrue(valid("2028-02-29"))
    for (const date of ["2027-02-30", "2027-02-29", "2027-13-01", "27-01-01", "2027-1-1"]) {
      assert.isFalse(valid(date), date)
    }
  })
})

describe("positionBetween", () => {
  it("orders new positions between their neighbours, byte-wise", () => {
    const first = positionBetween(null, null)
    const last = positionBetween(first, null)
    const middle = positionBetween(first, last)
    assert.isTrue(first < middle && middle < last)
    assert.isTrue(positionBetween(null, first) < first)
  })

  it("lets tied neighbours share a position instead of failing", () => {
    assert.strictEqual(positionBetween("a1", "a1"), "a1")
  })
})

/** An org owner with a board, its statuses by name, and a client signed in as the owner. */
const ownerWithBoard = Effect.gen(function* () {
  const setup = yield* ownerWithOrg
  const board = yield* setup.client.boards.create({
    params: { orgId: setup.org.id },
    payload: { name: "Website", key: "WEB" }
  })
  const statuses = yield* setup.client.statuses.list({ params: { boardId: board.id } })
  const status = (name: string) => {
    const found = statuses.find((s) => s.name === name)
    if (!found) throw new Error(`no status ${name}`)
    return found
  }
  const types = yield* setup.client.taskTypes.list({ params: { boardId: board.id } })
  const type = (name: string) => {
    const found = types.find((t) => t.name === name)
    if (!found) throw new Error(`no type ${name}`)
    return found.id
  }
  return { ...setup, board, statuses, status, types, type }
})

/** Adds a new org member to the board with a board role, leaving the owner signed in. */
const boardMember = (
  setup: {
    readonly org: { readonly id: Board["orgId"] }
    readonly board: Board
    readonly owner: Parameters<typeof signInAs>[0]
  },
  roleId: Role["id"]
) =>
  Effect.gen(function* () {
    const client = yield* makeClient
    const user = yield* addMember(setup.org.id)
    yield* signInAs(setup.owner)
    yield* client.boardMembers.add({
      params: { boardId: setup.board.id },
      payload: { userId: user.id, roleId }
    })
    return user
  })

const titles = (tasks: ReadonlyArray<{ readonly title: string }>) => tasks.map((t) => t.title)

layer(TestApp, { timeout: "30 seconds" })((it) => {
  describe("statuses", () => {
    it.effect("new boards start with the default columns", () =>
      Effect.gen(function* () {
        const { statuses } = yield* ownerWithBoard
        assert.deepStrictEqual(
          statuses.map((s) => [s.name, s.category]),
          [
            ["Backlog", "todo"],
            ["Ready", "todo"],
            ["In progress", "in_progress"],
            ["In review", "in_progress"],
            ["Done", "done"]
          ]
        )
      })
    )

    it.effect("each category keeps at least one status", () =>
      Effect.gen(function* () {
        const { client, board, status } = yield* ownerWithBoard
        const done = status("Done")
        const remove = yield* client.statuses
          .delete({ params: { boardId: board.id, statusId: done.id }, query: {} })
          .pipe(Effect.flip)
        assert.strictEqual(remove._tag, "Conflict")
        const recategorize = yield* client.statuses
          .update({
            params: { boardId: board.id, statusId: done.id },
            payload: { category: "todo" }
          })
          .pipe(Effect.flip)
        assert.strictEqual(recategorize._tag, "Conflict")
      })
    )

    it.effect("names are unique per board, ignoring case", () =>
      Effect.gen(function* () {
        const { client, board } = yield* ownerWithBoard
        const error = yield* client.statuses
          .create({
            params: { boardId: board.id },
            payload: { name: "done", category: "done", color: "green" }
          })
          .pipe(Effect.flip)
        assert.strictEqual(error._tag, "Conflict")
      })
    )

    it.effect("deleting a status with tasks moves them, in order, to the end of another", () =>
      Effect.gen(function* () {
        const { client, board, status } = yield* ownerWithBoard
        const ready = status("Ready")
        const backlog = status("Backlog")
        const create = (title: string, statusId: Status["id"]) =>
          client.tasks.create({ params: { boardId: board.id }, payload: { title, statusId } })
        yield* create("Already in backlog", backlog.id)
        yield* create("First", ready.id)
        yield* create("Second", ready.id)

        const blocked = yield* client.statuses
          .delete({ params: { boardId: board.id, statusId: ready.id }, query: {} })
          .pipe(Effect.flip)
        assert.strictEqual(blocked._tag, "Conflict")

        yield* client.statuses.delete({
          params: { boardId: board.id, statusId: ready.id },
          query: { moveTo: backlog.id }
        })
        const tasks = yield* client.tasks.list({
          params: { boardId: board.id },
          query: { status: backlog.id }
        })
        assert.deepStrictEqual(titles(tasks), ["Already in backlog", "First", "Second"])
      })
    )

    it.effect("reordering lists every status once", () =>
      Effect.gen(function* () {
        const { client, board, statuses } = yield* ownerWithBoard
        const ids = statuses.map((s) => s.id)
        const partial = yield* client.statuses
          .reorder({ params: { boardId: board.id }, payload: { statusIds: ids.slice(1) } })
          .pipe(Effect.flip)
        assert.strictEqual(partial._tag, "ValidationError")
        const reversed = yield* client.statuses.reorder({
          params: { boardId: board.id },
          payload: { statusIds: [...ids].reverse() }
        })
        assert.deepStrictEqual(
          reversed.map((s) => s.name),
          ["Done", "In review", "In progress", "Ready", "Backlog"]
        )
      })
    )

    it.effect("only roles with board:manage_statuses can change columns", () =>
      Effect.gen(function* () {
        const setup = yield* ownerWithBoard
        const editor = yield* boardMember(setup, SystemRoleIds.editor)
        yield* signInAs(editor)
        const error = yield* setup.client.statuses
          .create({
            params: { boardId: setup.board.id },
            payload: { name: "QA", category: "in_progress", color: "pink" }
          })
          .pipe(Effect.flip)
        assert.strictEqual(error._tag, "Forbidden")
      })
    )
  })

  describe("task types", () => {
    it.effect("new boards start with Epic, Task, Story, Bug and Subtask", () =>
      Effect.gen(function* () {
        const { types } = yield* ownerWithBoard
        assert.deepStrictEqual(
          types.map((t) => [t.name, t.level, t.icon]),
          [
            ["Epic", "epic", "epic"],
            ["Task", "standard", "task"],
            ["Story", "standard", "story"],
            ["Bug", "standard", "bug"],
            ["Subtask", "subtask", "subtask"]
          ]
        )
      })
    )

    it.effect("boards can add their own types, with unique names", () =>
      Effect.gen(function* () {
        const { client, board } = yield* ownerWithBoard
        const spike = yield* client.taskTypes.create({
          params: { boardId: board.id },
          payload: { name: "Spike", level: "standard", icon: "spike", color: "yellow" }
        })
        const task = yield* client.tasks.create({
          params: { boardId: board.id },
          payload: { title: "Try the new payment API", typeId: spike.id }
        })
        assert.strictEqual(task.level, "standard")
        const clash = yield* client.taskTypes
          .create({
            params: { boardId: board.id },
            payload: { name: "bug", level: "standard", icon: "bug", color: "red" }
          })
          .pipe(Effect.flip)
        assert.strictEqual(clash._tag, "Conflict")
      })
    )

    it.effect(
      "hidden types can't be picked, but tasks keep them; each level keeps a visible type",
      () =>
        Effect.gen(function* () {
          const { client, board, type } = yield* ownerWithBoard
          const story = yield* client.tasks.create({
            params: { boardId: board.id },
            payload: { title: "As a rider I can book", typeId: type("Story") }
          })
          yield* client.taskTypes.update({
            params: { boardId: board.id, typeId: type("Story") },
            payload: { hidden: true }
          })
          const pick = yield* client.tasks
            .create({
              params: { boardId: board.id },
              payload: { title: "New", typeId: type("Story") }
            })
            .pipe(Effect.flip)
          assert.strictEqual(pick._tag, "ValidationError")
          const kept = yield* client.tasks.update({
            params: { taskId: story.id },
            payload: { title: "As a rider I can book a seat" }
          })
          assert.strictEqual(kept.typeId, type("Story"))

          const lastEpic = yield* client.taskTypes
            .update({
              params: { boardId: board.id, typeId: type("Epic") },
              payload: { hidden: true }
            })
            .pipe(Effect.flip)
          assert.strictEqual(lastEpic._tag, "Conflict")
        })
    )

    it.effect("changing a task's type can change its level, if the hierarchy fits", () =>
      Effect.gen(function* () {
        const { client, board, type } = yield* ownerWithBoard
        const story = yield* client.tasks.create({
          params: { boardId: board.id },
          payload: { title: "Bookings", typeId: type("Story") }
        })
        const epic = yield* client.tasks.update({
          params: { taskId: story.id },
          payload: { typeId: type("Epic") }
        })
        assert.strictEqual(epic.level, "epic")
        const child = yield* client.tasks.create({
          params: { boardId: board.id },
          payload: { title: "Change a booking", parentId: epic.id }
        })
        // A standard task can't become a subtask without a parent task.
        const orphan = yield* client.tasks
          .update({ params: { taskId: child.id }, payload: { typeId: type("Subtask") } })
          .pipe(Effect.flip)
        assert.strictEqual(orphan._tag, "ValidationError")

        const sql = yield* SqlClient.SqlClient
        const [entry] = yield* sql<{ diff: Record<string, unknown> }>`
          SELECT diff FROM activity_log WHERE entity_id = ${story.id} AND action = 'task.updated'
        `
        assert.deepStrictEqual(entry?.diff, { type: { from: "Story", to: "Epic" } })
      })
    )

    it.effect("deleting a type in use moves its tasks to another type of the same level", () =>
      Effect.gen(function* () {
        const { client, board, type } = yield* ownerWithBoard
        const bug = yield* client.tasks.create({
          params: { boardId: board.id },
          payload: { title: "Crash", typeId: type("Bug") }
        })
        const blocked = yield* client.taskTypes
          .delete({ params: { boardId: board.id, typeId: type("Bug") }, query: {} })
          .pipe(Effect.flip)
        assert.strictEqual(blocked._tag, "Conflict")
        const otherLevel = yield* client.taskTypes
          .delete({
            params: { boardId: board.id, typeId: type("Bug") },
            query: { moveTo: type("Epic") }
          })
          .pipe(Effect.flip)
        assert.strictEqual(otherLevel._tag, "Conflict")
        yield* client.taskTypes.delete({
          params: { boardId: board.id, typeId: type("Bug") },
          query: { moveTo: type("Task") }
        })
        const moved = yield* client.tasks.get({ params: { taskId: bug.id } })
        assert.strictEqual(moved.typeId, type("Task"))
        const remaining = yield* client.taskTypes.list({ params: { boardId: board.id } })
        assert.notInclude(
          remaining.map((t) => t.name),
          "Bug"
        )
      })
    )

    it.effect("types are board configuration: editors can't change them", () =>
      Effect.gen(function* () {
        const setup = yield* ownerWithBoard
        const editor = yield* boardMember(setup, SystemRoleIds.editor)
        yield* signInAs(editor)
        const error = yield* setup.client.taskTypes
          .create({
            params: { boardId: setup.board.id },
            payload: { name: "Chore", level: "standard", icon: "chore", color: "gray" }
          })
          .pipe(Effect.flip)
        assert.strictEqual(error._tag, "Forbidden")
      })
    )

    it.effect("the database rejects a type from another board", () =>
      Effect.gen(function* () {
        const { client, org, board } = yield* ownerWithBoard
        const other = yield* client.boards.create({
          params: { orgId: org.id },
          payload: { name: "Mobile", key: "MOB" }
        })
        const [foreign] = yield* client.taskTypes.list({ params: { boardId: other.id } })
        const task = yield* client.tasks.create({
          params: { boardId: board.id },
          payload: { title: "Here" }
        })
        const sql = yield* SqlClient.SqlClient
        const error =
          yield* sql`UPDATE tasks SET type_id = ${foreign?.id ?? ""} WHERE id = ${task.id}`.pipe(
            Effect.flip
          )
        assert.strictEqual(error._tag, "SqlError")
      })
    )
  })

  describe("type hierarchy", () => {
    it.effect("by default every type can contain every type at the next level", () =>
      Effect.gen(function* () {
        const { types, type } = yield* ownerWithBoard
        const childrenOf = (name: string) =>
          types
            .find((t) => t.name === name)
            ?.childTypeIds.map((id) => types.find((t) => t.id === id)?.name)
        assert.deepStrictEqual(childrenOf("Epic"), ["Task", "Story", "Bug"])
        assert.deepStrictEqual(childrenOf("Bug"), ["Subtask"])
        assert.deepStrictEqual(childrenOf("Subtask"), [])
        assert.isString(type("Epic"))
      })
    )

    it.effect("removing an arrow stops new placements but leaves existing tasks", () =>
      Effect.gen(function* () {
        const { client, board, type } = yield* ownerWithBoard
        const epic = yield* client.tasks.create({
          params: { boardId: board.id },
          payload: { title: "Payments", typeId: type("Epic") }
        })
        const existing = yield* client.tasks.create({
          params: { boardId: board.id },
          payload: { title: "Old bug", typeId: type("Bug"), parentId: epic.id }
        })
        // Epics may now hold Tasks and Stories, not Bugs.
        yield* client.taskTypes.setChildren({
          params: { boardId: board.id, typeId: type("Epic") },
          payload: { childTypeIds: [type("Task"), type("Story")] }
        })
        const blocked = yield* client.tasks
          .create({
            params: { boardId: board.id },
            payload: { title: "New bug", typeId: type("Bug"), parentId: epic.id }
          })
          .pipe(Effect.flip)
        assert.strictEqual(blocked._tag, "ValidationError")
        const moveIn = yield* client.tasks.create({
          params: { boardId: board.id },
          payload: { title: "Loose", typeId: type("Bug") }
        })
        const parented = yield* client.tasks
          .update({ params: { taskId: moveIn.id }, payload: { parentId: epic.id } })
          .pipe(Effect.flip)
        assert.strictEqual(parented._tag, "ValidationError")
        // The bug already under the epic stays, and can still be edited.
        const renamed = yield* client.tasks.update({
          params: { taskId: existing.id },
          payload: { title: "Old bug, renamed" }
        })
        assert.strictEqual(renamed.parent?.id, epic.id)
        // Turning a Task under the epic into a Bug is a new placement too.
        const task = yield* client.tasks.create({
          params: { boardId: board.id },
          payload: { title: "Task", parentId: epic.id }
        })
        const retype = yield* client.tasks
          .update({ params: { taskId: task.id }, payload: { typeId: type("Bug") } })
          .pipe(Effect.flip)
        assert.strictEqual(retype._tag, "ValidationError")
      })
    )

    it.effect("a type without subtask arrows can't get subtasks; defaults follow the arrows", () =>
      Effect.gen(function* () {
        const { client, board, type } = yield* ownerWithBoard
        const spike = yield* client.taskTypes.create({
          params: { boardId: board.id },
          payload: { name: "Spike", level: "standard", icon: "spike", color: "yellow" }
        })
        // New types fit in like the others: epics can contain them, they can contain subtasks.
        assert.deepStrictEqual(spike.childTypeIds, [type("Subtask")])
        yield* client.taskTypes.setChildren({
          params: { boardId: board.id, typeId: spike.id },
          payload: { childTypeIds: [] }
        })
        const research = yield* client.tasks.create({
          params: { boardId: board.id },
          payload: { title: "Try the API", typeId: spike.id }
        })
        const step = yield* client.tasks
          .create({
            params: { boardId: board.id },
            payload: { title: "Read docs", parentId: research.id }
          })
          .pipe(Effect.flip)
        assert.strictEqual(step._tag, "ValidationError")

        // With a second subtask type that only Bugs can hold, a Bug's default subtask is it.
        const check = yield* client.taskTypes.create({
          params: { boardId: board.id },
          payload: { name: "Check", level: "subtask", icon: "question", color: "blue" }
        })
        for (const name of ["Task", "Story"]) {
          yield* client.taskTypes.setChildren({
            params: { boardId: board.id, typeId: type(name) },
            payload: { childTypeIds: [type("Subtask")] }
          })
        }
        yield* client.taskTypes.setChildren({
          params: { boardId: board.id, typeId: type("Bug") },
          payload: { childTypeIds: [check.id] }
        })
        const bug = yield* client.tasks.create({
          params: { boardId: board.id },
          payload: { title: "Crash", typeId: type("Bug") }
        })
        const child = yield* client.tasks.create({
          params: { boardId: board.id },
          payload: { title: "Verify", parentId: bug.id }
        })
        assert.strictEqual(child.typeId, check.id)
      })
    )

    it.effect("arrows only join neighbouring levels on the same board", () =>
      Effect.gen(function* () {
        const { client, board, type } = yield* ownerWithBoard
        const skip = yield* client.taskTypes
          .setChildren({
            params: { boardId: board.id, typeId: type("Epic") },
            payload: { childTypeIds: [type("Subtask")] }
          })
          .pipe(Effect.flip)
        assert.strictEqual(skip._tag, "ValidationError")
        const fromSubtask = yield* client.taskTypes
          .setChildren({
            params: { boardId: board.id, typeId: type("Subtask") },
            payload: { childTypeIds: [type("Task")] }
          })
          .pipe(Effect.flip)
        assert.strictEqual(fromSubtask._tag, "ValidationError")
      })
    )
  })

  describe("labels", () => {
    it.effect("editors can create labels; only board:update can change them", () =>
      Effect.gen(function* () {
        const setup = yield* ownerWithBoard
        const editor = yield* boardMember(setup, SystemRoleIds.editor)
        const viewer = yield* boardMember(setup, SystemRoleIds.viewer)
        const { client, board } = setup

        yield* signInAs(editor)
        const label = yield* client.labels.create({
          params: { boardId: board.id },
          payload: { name: "Payments", color: "pink" }
        })
        const rename = yield* client.labels
          .update({ params: { boardId: board.id, labelId: label.id }, payload: { name: "Money" } })
          .pipe(Effect.flip)
        assert.strictEqual(rename._tag, "Forbidden")

        yield* signInAs(viewer)
        const create = yield* client.labels
          .create({ params: { boardId: board.id }, payload: { name: "Email", color: "blue" } })
          .pipe(Effect.flip)
        assert.strictEqual(create._tag, "Forbidden")
      })
    )
  })

  describe("tasks", () => {
    it.effect("keys count up per board, starting in the first column", () =>
      Effect.gen(function* () {
        const { client, board, status, type } = yield* ownerWithBoard
        const first = yield* client.tasks.create({
          params: { boardId: board.id },
          payload: { title: "First" }
        })
        const second = yield* client.tasks.create({
          params: { boardId: board.id },
          payload: { title: "Second", priority: "urgent", dueDate: "2027-01-31" }
        })
        assert.deepStrictEqual([first.key, second.key], ["WEB-1", "WEB-2"])
        assert.strictEqual(first.statusId, status("Backlog").id)
        // Without a type, the board's first visible standard type: Task.
        assert.strictEqual(first.typeId, type("Task"))
        assert.strictEqual(first.level, "standard")
        assert.strictEqual(second.dueDate, "2027-01-31")

        const found = yield* client.tasks.getByNumber({ params: { boardId: board.id, number: 2 } })
        assert.strictEqual(found.id, second.id)
        assert.isTrue(found.canEdit)
      })
    )

    it.effect("epics hold tasks and tasks hold subtasks", () =>
      Effect.gen(function* () {
        const { client, board, status, type } = yield* ownerWithBoard
        const create = (payload: Parameters<typeof client.tasks.create>[0]["payload"]) =>
          client.tasks.create({ params: { boardId: board.id }, payload })
        const epic = yield* create({ title: "Online bookings", typeId: type("Epic") })
        const task = yield* create({ title: "Change a booking", parentId: epic.id })
        const subtask = yield* create({ title: "Pick a new date", parentId: task.id })
        assert.strictEqual(task.typeId, type("Task"))
        assert.strictEqual(subtask.typeId, type("Subtask"))
        assert.strictEqual(subtask.level, "subtask")
        assert.strictEqual(subtask.parent?.key, task.key)

        const fail = (payload: Parameters<typeof create>[0]) =>
          create(payload).pipe(
            Effect.flip,
            Effect.map((e) => e._tag)
          )
        assert.strictEqual(
          yield* fail({ title: "Epic in epic", typeId: type("Epic"), parentId: epic.id }),
          "ValidationError"
        )
        assert.strictEqual(
          yield* fail({ title: "Orphan", typeId: type("Subtask") }),
          "ValidationError"
        )
        // Any standard type can hold subtasks, e.g. a Bug.
        const bug = yield* create({
          title: "Crash on save",
          typeId: type("Bug"),
          parentId: epic.id
        })
        const bugStep = yield* create({ title: "Find the cause", parentId: bug.id })
        assert.strictEqual(bugStep.typeId, type("Subtask"))
        assert.strictEqual(yield* fail({ title: "Deep", parentId: subtask.id }), "ValidationError")

        // The database trigger backs the rules up, even if the service is bypassed.
        const sql = yield* SqlClient.SqlClient
        const orphaned =
          yield* sql`UPDATE tasks SET parent_id = NULL WHERE id = ${subtask.id}`.pipe(Effect.flip)
        assert.strictEqual(orphaned._tag, "SqlError")
        const nested =
          yield* sql`UPDATE tasks SET parent_id = ${subtask.id} WHERE id = ${task.id}`.pipe(
            Effect.flip
          )
        assert.strictEqual(nested._tag, "SqlError")

        // A task with subtasks can't become a subtask or an epic.
        const retype = yield* client.tasks
          .update({
            params: { taskId: task.id },
            payload: { typeId: type("Epic"), parentId: null }
          })
          .pipe(Effect.flip)
        assert.strictEqual(retype._tag, "ValidationError")

        // Progress counts children in a "done" status.
        yield* client.tasks.move({
          params: { taskId: subtask.id },
          payload: { statusId: status("Done").id }
        })
        const parent = yield* client.tasks.get({ params: { taskId: task.id } })
        assert.deepStrictEqual([parent.childCount, parent.childrenDone], [1, 1])
        assert.deepStrictEqual(
          parent.children.map((c) => c.key),
          [subtask.key]
        )
      })
    )

    it.effect("parents must be on the same board", () =>
      Effect.gen(function* () {
        const { client, org, board } = yield* ownerWithBoard
        const other = yield* client.boards.create({
          params: { orgId: org.id },
          payload: { name: "Mobile", key: "MOB" }
        })
        const epic = yield* client.tasks.create({
          params: { boardId: other.id },
          payload: {
            title: "Elsewhere",
            typeId: (yield* client.taskTypes.list({ params: { boardId: other.id } })).find(
              (t) => t.level === "epic"
            )?.id as TaskTypeId
          }
        })
        const error = yield* client.tasks
          .create({ params: { boardId: board.id }, payload: { title: "Here", parentId: epic.id } })
          .pipe(Effect.flip)
        assert.strictEqual(error._tag, "ValidationError")
      })
    )

    it.effect("moves place a task between its neighbours, in any column", () =>
      Effect.gen(function* () {
        const { client, board, status } = yield* ownerWithBoard
        const backlog = status("Backlog")
        const doing = status("In progress")
        const ids: Record<string, TaskId> = {}
        for (const title of ["A", "B", "C"]) {
          ids[title] = (yield* client.tasks.create({
            params: { boardId: board.id },
            payload: { title }
          })).id
        }
        const column = (statusId: Status["id"]) =>
          client.tasks
            .list({ params: { boardId: board.id }, query: { status: statusId } })
            .pipe(Effect.map(titles))
        const move = (
          title: string,
          payload: Omit<Parameters<typeof client.tasks.move>[0]["payload"], "statusId"> & {
            statusId?: Status["id"]
          }
        ) =>
          client.tasks.move({
            params: { taskId: ids[title] as TaskId },
            payload: { statusId: backlog.id, ...payload }
          })

        yield* move("C", { before: ids.A as TaskId })
        assert.deepStrictEqual(yield* column(backlog.id), ["C", "A", "B"])
        yield* move("C", { after: ids.B as TaskId })
        assert.deepStrictEqual(yield* column(backlog.id), ["A", "B", "C"])
        yield* move("B", { after: ids.A as TaskId })
        assert.deepStrictEqual(yield* column(backlog.id), ["A", "B", "C"])

        yield* move("A", { statusId: doing.id })
        yield* move("C", { statusId: doing.id, before: ids.A as TaskId })
        assert.deepStrictEqual(yield* column(doing.id), ["C", "A"])
        assert.deepStrictEqual(yield* column(backlog.id), ["B"])

        const stray = yield* move("B", { statusId: backlog.id, after: ids.A as TaskId }).pipe(
          Effect.flip
        )
        assert.strictEqual(stray._tag, "ValidationError")

        const sql = yield* SqlClient.SqlClient
        const moved = yield* sql<{ diff: unknown }>`
          SELECT diff FROM activity_log WHERE entity_id = ${ids.A as string} AND action = 'task.moved'
        `
        assert.deepStrictEqual(moved[0]?.diff, { status: { from: "Backlog", to: "In progress" } })
      })
    )

    it.effect("filters by assignee, label, type and text", () =>
      Effect.gen(function* () {
        const { client, owner, board, type } = yield* ownerWithBoard
        const label = yield* client.labels.create({
          params: { boardId: board.id },
          payload: { name: "Payments", color: "pink" }
        })
        yield* client.tasks.create({
          params: { boardId: board.id },
          payload: { title: "Refund fails", assigneeId: owner.id, labelIds: [label.id] }
        })
        yield* client.tasks.create({
          params: { boardId: board.id },
          payload: { title: "Big plan", typeId: type("Epic") }
        })
        yield* client.tasks.create({
          params: { boardId: board.id },
          payload: { title: "100% done?" }
        })

        const list = (query: Parameters<typeof client.tasks.list>[0]["query"]) =>
          client.tasks.list({ params: { boardId: board.id }, query }).pipe(Effect.map(titles))
        assert.deepStrictEqual(yield* list({ assignee: owner.id }), ["Refund fails"])
        assert.deepStrictEqual(yield* list({ assignee: "none" }), ["Big plan", "100% done?"])
        assert.deepStrictEqual(yield* list({ label: label.id }), ["Refund fails"])
        assert.deepStrictEqual(yield* list({ type: type("Epic") }), ["Big plan"])
        assert.deepStrictEqual(yield* list({ q: "refund" }), ["Refund fails"])
        assert.deepStrictEqual(yield* list({ q: "web-2" }), ["Big plan"])
        // % is matched literally, not as a wildcard.
        assert.deepStrictEqual(yield* list({ q: "100%" }), ["100% done?"])
      })
    )

    it.effect("viewers can read tasks but not create them", () =>
      Effect.gen(function* () {
        const setup = yield* ownerWithBoard
        yield* setup.client.tasks.create({
          params: { boardId: setup.board.id },
          payload: { title: "Visible" }
        })
        const viewer = yield* boardMember(setup, SystemRoleIds.viewer)
        yield* signInAs(viewer)
        const tasks = yield* setup.client.tasks.list({
          params: { boardId: setup.board.id },
          query: {}
        })
        assert.deepStrictEqual(titles(tasks), ["Visible"])
        assert.isFalse(
          (yield* setup.client.tasks.get({ params: { taskId: tasks[0]?.id as TaskId } })).canEdit
        )
        const error = yield* setup.client.tasks
          .create({ params: { boardId: setup.board.id }, payload: { title: "Nope" } })
          .pipe(Effect.flip)
        assert.strictEqual(error._tag, "Forbidden")
      })
    )

    it.effect("tasks on a board you can't see are not found", () =>
      Effect.gen(function* () {
        const { client, org, board } = yield* ownerWithBoard
        const task = yield* client.tasks.create({
          params: { boardId: board.id },
          payload: { title: "Secret" }
        })
        yield* addMember(org.id)
        const error = yield* client.tasks.get({ params: { taskId: task.id } }).pipe(Effect.flip)
        assert.strictEqual(error._tag, "NotFound")
      })
    )

    it.effect("update-own allows editing your own tasks only", () =>
      Effect.gen(function* () {
        const setup = yield* ownerWithBoard
        const { client, org, board } = setup
        const role = yield* client.roles.create({
          params: { orgId: org.id },
          payload: {
            scope: "board",
            name: "Contributor",
            permissions: ["board:view", "task:create", "task:update_own"]
          }
        })
        const others = yield* client.tasks.create({
          params: { boardId: board.id },
          payload: { title: "Theirs" }
        })
        const contributor = yield* boardMember(setup, role.id)

        yield* signInAs(contributor)
        const mine = yield* client.tasks.create({
          params: { boardId: board.id },
          payload: { title: "Mine" }
        })
        assert.isTrue(mine.canEdit)
        const renamed = yield* client.tasks.update({
          params: { taskId: mine.id },
          payload: { title: "Still mine" }
        })
        assert.strictEqual(renamed.title, "Still mine")
        const blocked = yield* client.tasks
          .update({ params: { taskId: others.id }, payload: { title: "Taken" } })
          .pipe(Effect.flip)
        assert.strictEqual(blocked._tag, "Forbidden")
        const moveBlocked = yield* client.tasks
          .move({ params: { taskId: others.id }, payload: { statusId: setup.status("Done").id } })
          .pipe(Effect.flip)
        assert.strictEqual(moveBlocked._tag, "Forbidden")
        // No task:assign: can't assign, even themselves.
        const assign = yield* client.tasks
          .update({ params: { taskId: mine.id }, payload: { assigneeId: contributor.id } })
          .pipe(Effect.flip)
        assert.strictEqual(assign._tag, "Forbidden")
      })
    )

    it.effect("assignees must be able to see the board", () =>
      Effect.gen(function* () {
        const { client, owner, org, board } = yield* ownerWithBoard
        const outsider = yield* addMember(org.id)
        const stranger = yield* createUser("Stranger")
        yield* signInAs(owner)
        const task = yield* client.tasks.create({
          params: { boardId: board.id },
          payload: { title: "Who?" }
        })
        for (const user of [outsider, stranger]) {
          const error = yield* client.tasks
            .update({ params: { taskId: task.id }, payload: { assigneeId: user.id } })
            .pipe(Effect.flip)
          assert.strictEqual(error._tag, "ValidationError")
        }
        const assigned = yield* client.tasks.update({
          params: { taskId: task.id },
          payload: { assigneeId: owner.id }
        })
        assert.strictEqual(assigned.assignee?.id, owner.id)
      })
    )

    it.effect("updates record what changed and labels are replaced as a set", () =>
      Effect.gen(function* () {
        const { client, board } = yield* ownerWithBoard
        const [a, b] = [
          yield* client.labels.create({
            params: { boardId: board.id },
            payload: { name: "Alpha", color: "blue" }
          }),
          yield* client.labels.create({
            params: { boardId: board.id },
            payload: { name: "Beta", color: "green" }
          })
        ]
        const task = yield* client.tasks.create({
          params: { boardId: board.id },
          payload: { title: "Label me", labelIds: [a.id] }
        })
        const updated = yield* client.tasks.update({
          params: { taskId: task.id },
          payload: {
            labelIds: [b.id],
            priority: "high",
            description: { type: "doc", content: [{ type: "paragraph" }] }
          }
        })
        assert.deepStrictEqual(updated.labelIds, [b.id])
        assert.deepStrictEqual(updated.description, {
          type: "doc",
          content: [{ type: "paragraph" }]
        })

        const sql = yield* SqlClient.SqlClient
        const [entry] = yield* sql<{ diff: Record<string, unknown> }>`
          SELECT diff FROM activity_log WHERE entity_id = ${task.id} AND action = 'task.updated'
        `
        assert.deepStrictEqual(entry?.diff, {
          priority: { from: "medium", to: "high" },
          labels: { added: [b.id], removed: [a.id] },
          description: "changed"
        })
      })
    )

    it.effect("deleting a task takes its subtasks; an epic's tasks stay", () =>
      Effect.gen(function* () {
        const setup = yield* ownerWithBoard
        const { client, board } = setup
        const epic = yield* client.tasks.create({
          params: { boardId: board.id },
          payload: { title: "Epic", typeId: setup.type("Epic") }
        })
        const task = yield* client.tasks.create({
          params: { boardId: board.id },
          payload: { title: "Task", parentId: epic.id }
        })
        yield* client.tasks.create({
          params: { boardId: board.id },
          payload: { title: "Sub", parentId: task.id }
        })

        const editor = yield* boardMember(setup, SystemRoleIds.editor)
        yield* signInAs(editor)
        const forbidden = yield* client.tasks
          .delete({ params: { taskId: epic.id } })
          .pipe(Effect.flip)
        assert.strictEqual(forbidden._tag, "Forbidden")

        yield* signInAs(setup.owner)
        yield* client.tasks.delete({ params: { taskId: epic.id } })
        const left = yield* client.tasks.list({ params: { boardId: board.id }, query: {} })
        assert.deepStrictEqual(titles(left), ["Task", "Sub"])
        assert.isNull(left.find((t) => t.title === "Task")?.parentId)

        yield* client.tasks.delete({ params: { taskId: task.id } })
        assert.deepStrictEqual(
          yield* client.tasks.list({ params: { boardId: board.id }, query: {} }),
          []
        )
      })
    )

    it.effect("archived boards keep their tasks read-only", () =>
      Effect.gen(function* () {
        const { client, board } = yield* ownerWithBoard
        const task = yield* client.tasks.create({
          params: { boardId: board.id },
          payload: { title: "Frozen" }
        })
        yield* client.boards.archive({ params: { boardId: board.id } })
        const update = yield* client.tasks
          .update({ params: { taskId: task.id }, payload: { title: "Thawed" } })
          .pipe(Effect.flip)
        assert.strictEqual(update._tag, "Forbidden")
        const create = yield* client.tasks
          .create({ params: { boardId: board.id }, payload: { title: "New" } })
          .pipe(Effect.flip)
        assert.strictEqual(create._tag, "Forbidden")
      })
    )
  })
})
