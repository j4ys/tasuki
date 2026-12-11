import { Schema } from "effect"

/**
 * The permission catalog. Permissions are stored as plain strings, so adding
 * one is a code change only. Roles reference these by name.
 */
export const OrgPermissions = [
  "org:update",
  "org:delete",
  "org:manage_members",
  "org:invite",
  "org:manage_roles",
  "org:view_audit_log",
  "board:create"
] as const

export const BoardPermissions = [
  "board:view",
  "board:update",
  "board:archive",
  "board:manage_members",
  "board:manage_statuses",
  "board:manage_types",
  "task:create",
  "task:update",
  "task:update_own",
  "task:delete",
  "task:assign",
  "comment:create",
  "comment:delete_any",
  "attachment:upload",
  "attachment:delete_any"
] as const

export const OrgPermission = Schema.Literals(OrgPermissions)
export type OrgPermission = typeof OrgPermission.Type

export const BoardPermission = Schema.Literals(BoardPermissions)
export type BoardPermission = typeof BoardPermission.Type

export const Permission = Schema.Union([OrgPermission, BoardPermission])
export type Permission = typeof Permission.Type
