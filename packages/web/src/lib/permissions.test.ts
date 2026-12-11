import { BoardPermissions, OrgPermissions, type Permission } from "@tasuki/domain/Permissions"
import { describe, expect, it } from "vitest"
import {
  boardPermissionGroups,
  describePermissions,
  impliedBy,
  orgPermissionGroups,
  withImplied
} from "./permissions.ts"

const set = (...permissions: Array<Permission>) => new Set<Permission>(permissions)

describe("permission groups", () => {
  it("list every permission in the catalog exactly once", () => {
    const listed = (groups: typeof orgPermissionGroups | typeof boardPermissionGroups) =>
      groups.flatMap((group) => group.permissions.map((info) => info.permission))
    expect(listed(orgPermissionGroups).sort()).toEqual([...OrgPermissions].sort())
    expect(listed(boardPermissionGroups).sort()).toEqual([...BoardPermissions].sort())
  })
})

describe("impliedBy", () => {
  it("keeps board:view on, and update-own on while update-any is", () => {
    expect(impliedBy("board:view", set())).toBe(true)
    expect(impliedBy("task:update_own", set("task:update"))).toBe(true)
    expect(impliedBy("task:update_own", set())).toBe(false)
    expect(impliedBy("task:create", set("task:update"))).toBe(false)
  })
})

describe("withImplied", () => {
  it("adds what a board selection implies, in catalog order", () => {
    expect(withImplied("board", set("task:update", "comment:create"))).toEqual([
      "board:view",
      "task:update",
      "task:update_own",
      "comment:create"
    ])
  })

  it("adds nothing to org roles", () => {
    expect(withImplied("org", set("org:invite"))).toEqual(["org:invite"])
  })
})

describe("describePermissions", () => {
  it("summarizes a role in one sentence", () => {
    expect(describePermissions("board", set("board:view"))).toBe("Can view board.")
    expect(describePermissions("board", set("board:view", "comment:create"))).toBe(
      "Can view board and comment."
    )
    expect(describePermissions("org", set("org:invite", "board:create", "org:update"))).toBe(
      "Can update organization, invite people and create boards."
    )
  })

  it("doesn't repeat update-own next to update-any", () => {
    expect(describePermissions("board", set("task:update", "task:update_own"))).toBe(
      "Can view board and update any task."
    )
  })

  it("says so when a role has nothing or everything", () => {
    expect(describePermissions("org", set())).toBe("Can do nothing yet.")
    expect(describePermissions("board", new Set(BoardPermissions))).toBe("Can do everything here.")
  })
})
