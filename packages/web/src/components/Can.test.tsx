import { Board } from "@tasuki/domain/Boards"
import { BoardId, OrgId } from "@tasuki/domain/Ids"
import { MyOrg } from "@tasuki/domain/Orgs"
import type { BoardPermission } from "@tasuki/domain/Permissions"
import { RoleRef, SystemRoleIds } from "@tasuki/domain/Roles"
import { cleanup, render, screen } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"
import { Can } from "./Can.tsx"

const orgId = OrgId.make("01900000-0000-7000-8000-000000000001")

const org = new MyOrg({
  id: orgId,
  name: "Acme",
  slug: "acme",
  role: new RoleRef({ id: SystemRoleIds.member, name: "Member" }),
  permissions: ["board:create"],
  createdAt: new Date()
})

const board = (permissions: Array<BoardPermission>) =>
  new Board({
    id: BoardId.make("01900000-0000-7000-8000-000000000002"),
    orgId,
    name: "Website",
    key: "WEB",
    description: "",
    visibility: "private",
    defaultRole: new RoleRef({ id: SystemRoleIds.viewer, name: "Viewer" }),
    permissions,
    createdAt: new Date(),
    archivedAt: null
  })

// Can reads the current org from the org route; stand in for it.
vi.mock("../routes/_authed/$orgSlug.tsx", () => ({ useOrg: () => org }))

afterEach(cleanup)

describe("<Can>", () => {
  it("shows its children for an org permission the user holds", () => {
    render(<Can perm="board:create">New board</Can>)
    expect(screen.getByText("New board")).toBeTruthy()
  })

  it("renders nothing, or the fallback, without the permission", () => {
    const { container } = render(<Can perm="org:invite">Invite</Can>)
    expect(container.textContent).toBe("")
    render(
      <Can perm="org:delete" fallback="Only the owner can delete it">
        Delete
      </Can>
    )
    expect(screen.getByText("Only the owner can delete it")).toBeTruthy()
    expect(screen.queryByText("Delete")).toBeNull()
  })

  it("checks board permissions against the board, not the org", () => {
    render(
      <>
        <Can perm="task:create" board={board(["board:view", "task:create"])}>
          New task
        </Can>
        <Can perm="board:update" board={board(["board:view", "task:create"])}>
          Board settings
        </Can>
      </>
    )
    expect(screen.getByText("New task")).toBeTruthy()
    expect(screen.queryByText("Board settings")).toBeNull()
  })
})
