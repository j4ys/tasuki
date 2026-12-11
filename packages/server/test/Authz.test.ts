import { assert, describe, it } from "@effect/vitest"
import type { BoardVisibility } from "@tasuki/domain/Boards"
import { RoleId } from "@tasuki/domain/Ids"
import { type BoardPermission, BoardPermissions } from "@tasuki/domain/Permissions"
import { SystemRoleIds } from "@tasuki/domain/Roles"
import {
  type BoardAccessVia,
  type BoardFacts,
  resolveBoardAccess,
  type StoredRole
} from "../src/services/Authz.ts"

// Board roles as seeded by migration 0003_orgs, plus a custom one.
const boardRoles = {
  boardAdmin: { id: SystemRoleIds.boardAdmin, name: "Board Admin", permissions: [] },
  editor: {
    id: SystemRoleIds.editor,
    name: "Editor",
    permissions: [
      "board:view",
      "task:create",
      "task:update",
      "task:update_own",
      "task:assign",
      "comment:create",
      "attachment:upload"
    ]
  },
  commenter: {
    id: SystemRoleIds.commenter,
    name: "Commenter",
    permissions: ["board:view", "comment:create"]
  },
  viewer: { id: SystemRoleIds.viewer, name: "Viewer", permissions: ["board:view"] },
  triager: {
    id: RoleId.make("01900000-0000-7000-8000-0000000000aa"),
    name: "Triager",
    permissions: ["board:view", "task:assign"]
  },
  // Not something the API lets you create (board roles must include board:view),
  // but the resolver must still treat it as no access.
  blind: {
    id: RoleId.make("01900000-0000-7000-8000-0000000000bb"),
    name: "Blind",
    permissions: ["task:create"]
  }
} satisfies Record<string, StoredRole>

const orgRoles = {
  owner: SystemRoleIds.owner,
  admin: SystemRoleIds.admin,
  member: SystemRoleIds.member,
  customOrgRole: RoleId.make("01900000-0000-7000-8000-0000000000cc")
}

const all = new Set<BoardPermission>(BoardPermissions)
const perms = (role: StoredRole) => new Set(role.permissions as Array<BoardPermission>)

interface Case {
  readonly org: keyof typeof orgRoles
  readonly member: keyof typeof boardRoles | null
  readonly visibility: BoardVisibility
  readonly defaultRole?: keyof typeof boardRoles
  readonly archived?: boolean
  /** null = can't see the board (the API answers 404). */
  readonly expected: { readonly via: BoardAccessVia; readonly permissions: Set<string> } | null
}

const cases: ReadonlyArray<Case> = [
  // Org owners and admins see every board with every permission, member or not.
  {
    org: "owner",
    member: null,
    visibility: "private",
    expected: { via: "org_admin", permissions: all }
  },
  {
    org: "admin",
    member: null,
    visibility: "private",
    expected: { via: "org_admin", permissions: all }
  },
  {
    org: "admin",
    member: "viewer",
    visibility: "org",
    expected: { via: "org_admin", permissions: all }
  },

  // Plain members: a private board is invisible unless they're on it.
  { org: "member", member: null, visibility: "private", expected: null },
  { org: "customOrgRole", member: null, visibility: "private", expected: null },
  {
    org: "member",
    member: "editor",
    visibility: "private",
    expected: { via: "membership", permissions: perms(boardRoles.editor) }
  },
  {
    org: "member",
    member: "commenter",
    visibility: "private",
    expected: { via: "membership", permissions: perms(boardRoles.commenter) }
  },
  {
    org: "member",
    member: "viewer",
    visibility: "private",
    expected: { via: "membership", permissions: perms(boardRoles.viewer) }
  },
  {
    org: "member",
    member: "triager",
    visibility: "private",
    expected: { via: "membership", permissions: perms(boardRoles.triager) }
  },
  // Board Admin gets the whole board catalog whatever is stored.
  {
    org: "member",
    member: "boardAdmin",
    visibility: "private",
    expected: { via: "membership", permissions: all }
  },

  // Org-visible boards: non-members get the default role; members keep their own role,
  // even when the default would give more.
  {
    org: "member",
    member: null,
    visibility: "org",
    expected: { via: "default_role", permissions: perms(boardRoles.viewer) }
  },
  {
    org: "member",
    member: null,
    visibility: "org",
    defaultRole: "editor",
    expected: { via: "default_role", permissions: perms(boardRoles.editor) }
  },
  {
    org: "customOrgRole",
    member: null,
    visibility: "org",
    defaultRole: "commenter",
    expected: { via: "default_role", permissions: perms(boardRoles.commenter) }
  },
  {
    org: "member",
    member: "viewer",
    visibility: "org",
    defaultRole: "editor",
    expected: { via: "membership", permissions: perms(boardRoles.viewer) }
  },

  // A role without board:view grants nothing.
  { org: "member", member: "blind", visibility: "private", expected: null },
  { org: "member", member: "blind", visibility: "org", expected: null },

  // Archived boards keep only view and archive (to restore).
  {
    org: "owner",
    member: null,
    visibility: "private",
    archived: true,
    expected: { via: "org_admin", permissions: new Set(["board:view", "board:archive"]) }
  },
  {
    org: "member",
    member: "boardAdmin",
    visibility: "private",
    archived: true,
    expected: { via: "membership", permissions: new Set(["board:view", "board:archive"]) }
  },
  {
    org: "member",
    member: "editor",
    visibility: "private",
    archived: true,
    expected: { via: "membership", permissions: new Set(["board:view"]) }
  },
  {
    org: "member",
    member: null,
    visibility: "org",
    archived: true,
    expected: { via: "default_role", permissions: new Set(["board:view"]) }
  },
  { org: "member", member: null, visibility: "private", archived: true, expected: null }
]

const describeCase = (c: Case) =>
  [
    `org ${c.org}`,
    c.member ? `board ${c.member}` : "not on board",
    c.visibility,
    c.defaultRole ? `default ${c.defaultRole}` : "",
    c.archived ? "archived" : ""
  ]
    .filter(Boolean)
    .join(", ")

describe("resolveBoardAccess", () => {
  for (const c of cases) {
    it(describeCase(c), () => {
      const facts: BoardFacts = {
        visibility: c.visibility,
        archived: c.archived ?? false,
        orgRoleId: orgRoles[c.org],
        membership: c.member ? boardRoles[c.member] : null,
        defaultRole: boardRoles[c.defaultRole ?? "viewer"]
      }
      const decision = resolveBoardAccess(facts)
      if (c.expected === null) {
        assert.isNull(decision)
        return
      }
      assert.isNotNull(decision)
      assert.strictEqual(decision?.via, c.expected.via)
      assert.deepStrictEqual(
        [...(decision?.permissions ?? [])].sort(),
        [...c.expected.permissions].sort()
      )
    })
  }

  it("covers every org role, board role and visibility", () => {
    const covered = (key: keyof Case) => new Set<unknown>(cases.map((c) => c[key]))
    for (const org of Object.keys(orgRoles)) assert.isTrue(covered("org").has(org), org)
    for (const role of Object.keys(boardRoles)) assert.isTrue(covered("member").has(role), role)
    assert.deepStrictEqual([...covered("visibility")].sort(), ["org", "private"])
  })
})
