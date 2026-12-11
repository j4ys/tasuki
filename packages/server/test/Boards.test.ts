import { assert, describe, layer } from "@effect/vitest"
import { SystemRoleIds } from "@tasuki/domain/Roles"
import { Effect } from "effect"
import { SqlClient } from "effect/sql"
import {
  addMember,
  createUser,
  lastInviteToken,
  ownerWithOrg,
  signInAs,
  TestApp
} from "./support/TestApp.ts"

/** An org owner with one private board, signed in as the owner. */
const ownerWithBoard = Effect.gen(function* () {
  const setup = yield* ownerWithOrg
  const board = yield* setup.client.boards.create({
    params: { orgId: setup.org.id },
    payload: { name: "Website", key: "WEB" }
  })
  return { ...setup, board }
})

layer(TestApp, { timeout: "30 seconds" })((it) => {
  describe("boards", () => {
    it.effect("the creator becomes Board Admin of a private board", () =>
      Effect.gen(function* () {
        const { client, owner, board } = yield* ownerWithBoard
        assert.strictEqual(board.visibility, "private")
        assert.strictEqual(board.defaultRole.id, SystemRoleIds.viewer)
        assert.include(board.permissions, "board:manage_members")
        const members = yield* client.boardMembers.list({ params: { boardId: board.id } })
        assert.deepStrictEqual(
          members.map((m) => [m.user.id, m.role.id]),
          [[owner.id, SystemRoleIds.boardAdmin]]
        )
      })
    )

    it.effect("boards can be found by key, ignoring case, but not by outsiders", () =>
      Effect.gen(function* () {
        const { client, org, board } = yield* ownerWithBoard
        const found = yield* client.boards.getByKey({ params: { orgId: org.id, key: "web" } })
        assert.strictEqual(found.id, board.id)
        yield* addMember(org.id)
        const hidden = yield* client.boards
          .getByKey({ params: { orgId: org.id, key: "WEB" } })
          .pipe(Effect.flip)
        assert.strictEqual(hidden._tag, "NotFound")
      })
    )

    it.effect("keys are unique per org, including archived boards", () =>
      Effect.gen(function* () {
        const { client, org, board } = yield* ownerWithBoard
        yield* client.boards.archive({ params: { boardId: board.id } })
        const error = yield* client.boards
          .create({ params: { orgId: org.id }, payload: { name: "Again", key: "WEB" } })
          .pipe(Effect.flip)
        assert.strictEqual(error._tag, "Conflict")
      })
    )

    it.effect("members without board:create can't create boards", () =>
      Effect.gen(function* () {
        const { client, org } = yield* ownerWithOrg
        const role = yield* client.roles.create({
          params: { orgId: org.id },
          payload: { scope: "org", name: "Guest", permissions: [] }
        })
        yield* addMember(org.id, role.id)
        const error = yield* client.boards
          .create({ params: { orgId: org.id }, payload: { name: "Nope", key: "NOPE" } })
          .pipe(Effect.flip)
        assert.strictEqual(error._tag, "Forbidden")
      })
    )

    it.effect("a private board is invisible to org members who aren't on it", () =>
      Effect.gen(function* () {
        const { client, org, board } = yield* ownerWithBoard
        yield* addMember(org.id)
        const list = yield* client.boards.list({ params: { orgId: org.id }, query: {} })
        assert.deepStrictEqual(list, [])
        const get = yield* client.boards.get({ params: { boardId: board.id } }).pipe(Effect.flip)
        assert.strictEqual(get._tag, "NotFound")
        const members = yield* client.boardMembers
          .list({ params: { boardId: board.id } })
          .pipe(Effect.flip)
        assert.strictEqual(members._tag, "NotFound")
        const update = yield* client.boards
          .update({ params: { boardId: board.id }, payload: { name: "Mine" } })
          .pipe(Effect.flip)
        assert.strictEqual(update._tag, "NotFound")
      })
    )

    it.effect("people outside the org can't see any board", () =>
      Effect.gen(function* () {
        const { client, board } = yield* ownerWithBoard
        yield* client.boards.update({
          params: { boardId: board.id },
          payload: { visibility: "org" }
        })
        yield* signInAs(yield* createUser("Stranger"))
        const error = yield* client.boards.get({ params: { boardId: board.id } }).pipe(Effect.flip)
        assert.strictEqual(error._tag, "NotFound")
      })
    )

    it.effect("org admins see private boards they aren't on", () =>
      Effect.gen(function* () {
        const { client, org, board } = yield* ownerWithBoard
        yield* addMember(org.id, SystemRoleIds.admin)
        const list = yield* client.boards.list({ params: { orgId: org.id }, query: {} })
        assert.deepStrictEqual(
          list.map((b) => b.id),
          [board.id]
        )
        assert.include(list[0]?.permissions ?? [], "board:manage_members")
      })
    )

    it.effect("org-visible boards give other members the default role", () =>
      Effect.gen(function* () {
        const { client, owner, org, board } = yield* ownerWithBoard
        yield* client.boards.update({
          params: { boardId: board.id },
          payload: { visibility: "org", defaultRoleId: SystemRoleIds.commenter }
        })
        yield* addMember(org.id)
        const seen = yield* client.boards.get({ params: { boardId: board.id } })
        assert.deepStrictEqual([...seen.permissions].sort(), ["board:view", "comment:create"])
        const error = yield* client.boards
          .update({ params: { boardId: board.id }, payload: { name: "Mine" } })
          .pipe(Effect.flip)
        assert.strictEqual(error._tag, "Forbidden")

        // Back to private: the member loses sight of it.
        yield* signInAs(owner)
        yield* client.boards.update({
          params: { boardId: board.id },
          payload: { visibility: "private" }
        })
        const list = yield* client.boards.list({ params: { orgId: org.id }, query: {} })
        assert.lengthOf(list, 1)
      })
    )

    it.effect("the default role must be a board role", () =>
      Effect.gen(function* () {
        const { client, board } = yield* ownerWithBoard
        const error = yield* client.boards
          .update({
            params: { boardId: board.id },
            payload: { defaultRoleId: SystemRoleIds.admin }
          })
          .pipe(Effect.flip)
        assert.strictEqual(error._tag, "NotFound")
      })
    )

    it.effect("archived boards are read-only until restored", () =>
      Effect.gen(function* () {
        const { client, org, board } = yield* ownerWithBoard
        const archived = yield* client.boards.archive({ params: { boardId: board.id } })
        assert.isNotNull(archived.archivedAt)
        assert.deepStrictEqual([...archived.permissions].sort(), ["board:archive", "board:view"])

        const active = yield* client.boards.list({ params: { orgId: org.id }, query: {} })
        assert.deepStrictEqual(active, [])
        const listed = yield* client.boards.list({
          params: { orgId: org.id },
          query: { status: "archived" }
        })
        assert.deepStrictEqual(
          listed.map((b) => b.id),
          [board.id]
        )

        const error = yield* client.boards
          .update({ params: { boardId: board.id }, payload: { name: "Renamed" } })
          .pipe(Effect.flip)
        assert.strictEqual(error._tag, "Forbidden")

        const restored = yield* client.boards.restore({ params: { boardId: board.id } })
        assert.isNull(restored.archivedAt)
        const renamed = yield* client.boards.update({
          params: { boardId: board.id },
          payload: { name: "Renamed" }
        })
        assert.strictEqual(renamed.name, "Renamed")
      })
    )

    it.effect("changes are written to the activity log", () =>
      Effect.gen(function* () {
        const { client, board } = yield* ownerWithBoard
        yield* client.boards.update({
          params: { boardId: board.id },
          payload: { visibility: "org" }
        })
        const sql = yield* SqlClient.SqlClient
        const rows = yield* sql<{ action: string; diff: Record<string, unknown> }>`
          SELECT action, diff FROM activity_log WHERE board_id = ${board.id} ORDER BY created_at, id
        `
        assert.deepStrictEqual(
          rows.map((r) => r.action),
          ["board.created", "board.updated"]
        )
        assert.deepStrictEqual(rows[1]?.diff, { visibility: { from: "private", to: "org" } })
      })
    )
  })

  describe("board members", () => {
    it.effect("members get their board role on a private board", () =>
      Effect.gen(function* () {
        const { client, owner, org, board } = yield* ownerWithBoard
        const member = yield* addMember(org.id)
        yield* signInAs(owner)
        yield* client.boardMembers.add({
          params: { boardId: board.id },
          payload: { userId: member.id, roleId: SystemRoleIds.editor }
        })

        yield* signInAs(member)
        const seen = yield* client.boards.get({ params: { boardId: board.id } })
        assert.include(seen.permissions, "task:create")
        assert.notInclude(seen.permissions, "board:manage_members")
        const error = yield* client.boardMembers
          .remove({ params: { boardId: board.id, userId: owner.id } })
          .pipe(Effect.flip)
        assert.strictEqual(error._tag, "Forbidden")
      })
    )

    it.effect("only org members can be added, once", () =>
      Effect.gen(function* () {
        const { client, owner, board } = yield* ownerWithBoard
        const stranger = yield* createUser("Stranger")
        const outsider = yield* client.boardMembers
          .add({
            params: { boardId: board.id },
            payload: { userId: stranger.id, roleId: SystemRoleIds.viewer }
          })
          .pipe(Effect.flip)
        assert.strictEqual(outsider._tag, "NotFound")
        const twice = yield* client.boardMembers
          .add({
            params: { boardId: board.id },
            payload: { userId: owner.id, roleId: SystemRoleIds.viewer }
          })
          .pipe(Effect.flip)
        assert.strictEqual(twice._tag, "Conflict")
      })
    )

    it.effect("role changes and removal take effect immediately", () =>
      Effect.gen(function* () {
        const { client, owner, org, board } = yield* ownerWithBoard
        const member = yield* addMember(org.id)
        yield* signInAs(owner)
        yield* client.boardMembers.add({
          params: { boardId: board.id },
          payload: { userId: member.id, roleId: SystemRoleIds.viewer }
        })
        const changed = yield* client.boardMembers.changeRole({
          params: { boardId: board.id, userId: member.id },
          payload: { roleId: SystemRoleIds.boardAdmin }
        })
        assert.strictEqual(changed.role.id, SystemRoleIds.boardAdmin)

        yield* client.boardMembers.remove({ params: { boardId: board.id, userId: member.id } })
        yield* signInAs(member)
        const error = yield* client.boards.get({ params: { boardId: board.id } }).pipe(Effect.flip)
        assert.strictEqual(error._tag, "NotFound")
      })
    )
  })

  describe("custom roles", () => {
    it.effect("permissions must fit the scope", () =>
      Effect.gen(function* () {
        const { client, org } = yield* ownerWithOrg
        const attempts = [
          { scope: "org" as const, permissions: ["task:create" as const] },
          { scope: "org" as const, permissions: ["org:delete" as const] },
          { scope: "board" as const, permissions: ["task:create" as const] },
          { scope: "board" as const, permissions: ["board:view" as const, "org:invite" as const] }
        ]
        for (const attempt of attempts) {
          const error = yield* client.roles
            .create({ params: { orgId: org.id }, payload: { ...attempt, name: "Custom" } })
            .pipe(Effect.flip)
          assert.strictEqual(error._tag, "ValidationError", JSON.stringify(attempt))
        }
      })
    )

    it.effect("names are unique per scope, ignoring case and built-in names", () =>
      Effect.gen(function* () {
        const { client, org } = yield* ownerWithOrg
        const builtIn = yield* client.roles
          .create({
            params: { orgId: org.id },
            payload: { scope: "board", name: "editor", permissions: ["board:view"] }
          })
          .pipe(Effect.flip)
        assert.strictEqual(builtIn._tag, "Conflict")
        // The same name in the other scope is fine.
        yield* client.roles.create({
          params: { orgId: org.id },
          payload: { scope: "org", name: "Editor", permissions: [] }
        })
      })
    )

    it.effect("built-in roles can't be edited or deleted", () =>
      Effect.gen(function* () {
        const { client, org } = yield* ownerWithOrg
        const update = yield* client.roles
          .update({
            params: { orgId: org.id, roleId: SystemRoleIds.viewer },
            payload: { name: "Looker" }
          })
          .pipe(Effect.flip)
        assert.strictEqual(update._tag, "Forbidden")
        const remove = yield* client.roles
          .delete({ params: { orgId: org.id, roleId: SystemRoleIds.viewer }, query: {} })
          .pipe(Effect.flip)
        assert.strictEqual(remove._tag, "Forbidden")
      })
    )

    it.effect("editing a custom board role changes what its members can do", () =>
      Effect.gen(function* () {
        const { client, owner, org, board } = yield* ownerWithBoard
        const triager = yield* client.roles.create({
          params: { orgId: org.id },
          payload: { scope: "board", name: "Triager", permissions: ["board:view"] }
        })
        const member = yield* addMember(org.id)
        yield* signInAs(owner)
        yield* client.boardMembers.add({
          params: { boardId: board.id },
          payload: { userId: member.id, roleId: triager.id }
        })
        yield* client.roles.update({
          params: { orgId: org.id, roleId: triager.id },
          payload: { permissions: ["board:view", "task:assign"] }
        })
        yield* signInAs(member)
        const seen = yield* client.boards.get({ params: { boardId: board.id } })
        assert.deepStrictEqual([...seen.permissions].sort(), ["board:view", "task:assign"])
      })
    )

    it.effect("a role in use can only be deleted by moving its holders", () =>
      Effect.gen(function* () {
        const { client, owner, org, board } = yield* ownerWithBoard
        const triager = yield* client.roles.create({
          params: { orgId: org.id },
          payload: { scope: "board", name: "Triager", permissions: ["board:view"] }
        })
        const member = yield* addMember(org.id)
        yield* signInAs(owner)
        yield* client.boardMembers.add({
          params: { boardId: board.id },
          payload: { userId: member.id, roleId: triager.id }
        })
        yield* client.boards.update({
          params: { boardId: board.id },
          payload: { defaultRoleId: triager.id }
        })

        const blocked = yield* client.roles
          .delete({ params: { orgId: org.id, roleId: triager.id }, query: {} })
          .pipe(Effect.flip)
        assert.strictEqual(blocked._tag, "Conflict")
        const wrongScope = yield* client.roles
          .delete({
            params: { orgId: org.id, roleId: triager.id },
            query: { replacementRoleId: SystemRoleIds.member }
          })
          .pipe(Effect.flip)
        assert.strictEqual(wrongScope._tag, "NotFound")

        yield* client.roles.delete({
          params: { orgId: org.id, roleId: triager.id },
          query: { replacementRoleId: SystemRoleIds.commenter }
        })
        const members = yield* client.boardMembers.list({ params: { boardId: board.id } })
        assert.strictEqual(
          members.find((m) => m.user.id === member.id)?.role.id,
          SystemRoleIds.commenter
        )
        const updated = yield* client.boards.get({ params: { boardId: board.id } })
        assert.strictEqual(updated.defaultRole.id, SystemRoleIds.commenter)
      })
    )

    it.effect("an unused custom role can be deleted outright", () =>
      Effect.gen(function* () {
        const { client, org } = yield* ownerWithOrg
        const role = yield* client.roles.create({
          params: { orgId: org.id },
          payload: { scope: "org", name: "Spare", permissions: ["org:invite"] }
        })
        yield* client.roles.delete({ params: { orgId: org.id, roleId: role.id }, query: {} })
        const roles = yield* client.roles.list({ params: { orgId: org.id }, query: {} })
        assert.isFalse(roles.some((r) => r.id === role.id))
      })
    )
  })

  describe("invitations with boards", () => {
    it.effect("accepting adds the invitee to the granted boards", () =>
      Effect.gen(function* () {
        const { client, org, board } = yield* ownerWithBoard
        const invitee = yield* createUser("Invitee")
        const link = yield* client.invitations.create({
          params: { orgId: org.id },
          payload: {
            email: invitee.email,
            roleId: SystemRoleIds.member,
            boards: [{ boardId: board.id, roleId: SystemRoleIds.editor }]
          }
        })
        assert.deepStrictEqual(
          link.invitation.boards.map((b) => [b.key, b.role.name]),
          [["WEB", "Editor"]]
        )

        const token = yield* lastInviteToken(invitee.email)
        yield* signInAs(invitee)
        yield* client.invitations.accept({ params: { token } })
        const seen = yield* client.boards.get({ params: { boardId: board.id } })
        assert.include(seen.permissions, "task:create")
      })
    )

    it.effect("inviters can only grant boards whose members they manage", () =>
      Effect.gen(function* () {
        const { client, org, board } = yield* ownerWithBoard
        // A custom org role that can invite but isn't on the board.
        const recruiter = yield* client.roles.create({
          params: { orgId: org.id },
          payload: { scope: "org", name: "Recruiter", permissions: ["org:invite"] }
        })
        yield* addMember(org.id, recruiter.id)
        const invitee = yield* createUser("Invitee")
        const error = yield* client.invitations
          .create({
            params: { orgId: org.id },
            payload: {
              email: invitee.email,
              roleId: SystemRoleIds.member,
              boards: [{ boardId: board.id, roleId: SystemRoleIds.viewer }]
            }
          })
          .pipe(Effect.flip)
        assert.strictEqual(error._tag, "NotFound")
      })
    )
  })
})
