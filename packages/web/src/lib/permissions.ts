import type { BoardPermission, OrgPermission, Permission } from "@tasuki/domain/Permissions"
import type { RoleScope } from "@tasuki/domain/Roles"

export interface PermissionInfo<P extends Permission = Permission> {
  readonly permission: P
  readonly label: string
  readonly help: string
}

export interface PermissionGroup<P extends Permission = Permission> {
  readonly title: string
  readonly permissions: ReadonlyArray<PermissionInfo<P>>
}

/** How the role editor groups and names permissions (wording from the design). */
export const orgPermissionGroups: ReadonlyArray<PermissionGroup<OrgPermission>> = [
  {
    title: "Organization",
    permissions: [
      { permission: "org:update", label: "Update organization", help: "Change its name and URL" },
      { permission: "org:delete", label: "Delete organization", help: "Remove it and every board" }
    ]
  },
  {
    title: "People",
    permissions: [
      {
        permission: "org:manage_members",
        label: "Manage members",
        help: "Change roles, remove people"
      },
      { permission: "org:invite", label: "Invite people", help: "Send and revoke invitations" },
      {
        permission: "org:manage_roles",
        label: "Manage roles",
        help: "Create and edit custom roles"
      },
      { permission: "org:view_audit_log", label: "View audit log", help: "See who changed what" }
    ]
  },
  {
    title: "Boards",
    permissions: [{ permission: "board:create", label: "Create boards", help: "Start a new board" }]
  }
]

export const boardPermissionGroups: ReadonlyArray<PermissionGroup<BoardPermission>> = [
  {
    title: "Board",
    permissions: [
      { permission: "board:view", label: "View board", help: "Always on for a board role" },
      {
        permission: "board:update",
        label: "Update board",
        help: "Name, description and visibility"
      },
      {
        permission: "board:manage_statuses",
        label: "Manage columns",
        help: "Add, rename and reorder"
      },
      {
        permission: "board:manage_types",
        label: "Manage task types",
        help: "Add, rename and hide types"
      },
      {
        permission: "board:manage_members",
        label: "Manage members",
        help: "Add people and set roles"
      },
      { permission: "board:archive", label: "Archive board", help: "Put the board away" }
    ]
  },
  {
    title: "Tasks",
    permissions: [
      { permission: "task:create", label: "Create tasks", help: "Add tasks to any column" },
      { permission: "task:update", label: "Update any task", help: "Edit and move every task" },
      {
        permission: "task:update_own",
        label: "Update own tasks",
        help: "Edit tasks they reported or are assigned"
      },
      { permission: "task:assign", label: "Assign tasks", help: "Choose who does the work" },
      { permission: "task:delete", label: "Delete tasks", help: "Remove tasks for good" }
    ]
  },
  {
    title: "Comments",
    permissions: [
      { permission: "comment:create", label: "Comment", help: "Write and edit their own" },
      {
        permission: "comment:delete_any",
        label: "Delete anyone’s comments",
        help: "Moderate discussion"
      }
    ]
  },
  {
    title: "Attachments",
    permissions: [
      { permission: "attachment:upload", label: "Upload files", help: "Attach files to tasks" },
      {
        permission: "attachment:delete_any",
        label: "Delete anyone’s files",
        help: "Remove any attachment"
      }
    ]
  }
]

export const permissionGroups = (scope: RoleScope): ReadonlyArray<PermissionGroup> =>
  scope === "org" ? orgPermissionGroups : boardPermissionGroups

/**
 * Permissions that are on whenever another one is: every board role can view
 * the board, and updating any task includes your own.
 */
export const impliedBy = (permission: Permission, held: ReadonlySet<Permission>): boolean =>
  permission === "board:view" || (permission === "task:update_own" && held.has("task:update"))

/** The permissions to store for a selection: the selection plus whatever it implies. */
export const withImplied = (scope: RoleScope, held: ReadonlySet<Permission>): Array<Permission> =>
  permissionGroups(scope)
    .flatMap((group) => group.permissions)
    .map((info) => info.permission)
    .filter(
      (permission) => held.has(permission) || (scope === "board" && impliedBy(permission, held))
    )

/** A one-line summary of a role, e.g. "Can view board, comment and upload files." */
export const describePermissions = (scope: RoleScope, held: ReadonlySet<Permission>): string => {
  const all = permissionGroups(scope).flatMap((group) => group.permissions)
  const effective = new Set(withImplied(scope, held))
  if (all.every((info) => effective.has(info.permission))) return "Can do everything here."
  const names = all
    .filter((info) => effective.has(info.permission))
    // "update any task" already says it; don't also list "update own tasks".
    .filter((info) => !(info.permission === "task:update_own" && effective.has("task:update")))
    .map((info) => info.label.toLowerCase())
  if (names.length === 0) return "Can do nothing yet."
  if (names.length === 1) return `Can ${names[0]}.`
  return `Can ${names.slice(0, -1).join(", ")} and ${names.at(-1)}.`
}
