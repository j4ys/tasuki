import { Schema } from "effect"
import { HttpApiEndpoint, HttpApiGroup } from "effect/http-api"
import { Authentication, User, UserId } from "./Auth.ts"
import { Conflict, Forbidden, NotFound } from "./Errors.ts"
import { BoardId, OrgId, RoleId } from "./Ids.ts"
import { BoardPermission } from "./Permissions.ts"
import { RoleRef } from "./Roles.ts"

/** The prefix of task keys (`WEB` in `WEB-42`). Unique within an org and never reused. */
export const BoardKey = Schema.String.check(
  Schema.isPattern(/^[A-Z][A-Z0-9]{1,9}$/, {
    message: "Use 2 to 10 uppercase letters or digits, starting with a letter"
  })
)

export const BoardName = Schema.String.check(
  Schema.isTrimmed({ message: "Remove leading and trailing spaces" }),
  Schema.isBetweenLength(1, 80, { message: "Must be 1 to 80 characters" })
)

export const BoardDescription = Schema.String.check(
  Schema.isMaxLength(2000, { message: "Must be at most 2000 characters" })
)

/**
 * `private`: only board members (and org owners and admins) can see it.
 * `org`: every org member can see it, with the board's default role.
 */
export const BoardVisibility = Schema.Literals(["private", "org"])
export type BoardVisibility = typeof BoardVisibility.Type

/** A board together with the current user's permissions on it. */
export class Board extends Schema.Class<Board>("Board")({
  id: BoardId,
  orgId: OrgId,
  name: Schema.String,
  key: Schema.String,
  description: Schema.String,
  visibility: BoardVisibility,
  /** What org members who aren't on the board get when visibility is `org`. */
  defaultRole: RoleRef,
  permissions: Schema.Array(BoardPermission),
  createdAt: Schema.Date,
  archivedAt: Schema.NullOr(Schema.Date)
}) {}

export const CreateBoard = Schema.Struct({
  name: BoardName,
  key: BoardKey,
  description: Schema.optional(BoardDescription),
  visibility: Schema.optional(BoardVisibility),
  defaultRoleId: Schema.optional(RoleId)
})
export type CreateBoard = typeof CreateBoard.Type

/** The key can't change: it is part of every task key on the board. */
export const UpdateBoard = Schema.Struct({
  name: Schema.optional(BoardName),
  description: Schema.optional(BoardDescription),
  visibility: Schema.optional(BoardVisibility),
  defaultRoleId: Schema.optional(RoleId)
})
export type UpdateBoard = typeof UpdateBoard.Type

export const BoardStatus = Schema.Literals(["active", "archived"])
export type BoardStatus = typeof BoardStatus.Type

export class BoardsApi extends HttpApiGroup.make("boards")
  .add(
    HttpApiEndpoint.get("list", "/orgs/:orgId/boards", {
      params: { orgId: OrgId },
      query: { status: Schema.optional(BoardStatus) },
      success: Schema.Array(Board),
      error: NotFound
    }),
    HttpApiEndpoint.post("create", "/orgs/:orgId/boards", {
      params: { orgId: OrgId },
      payload: CreateBoard,
      success: Board,
      error: [NotFound, Forbidden, Conflict]
    }),
    HttpApiEndpoint.get("get", "/boards/:boardId", {
      params: { boardId: BoardId },
      success: Board,
      error: NotFound
    }),
    // Board URLs use the key (`/acme/b/WEB`), so the web app looks boards up by it.
    HttpApiEndpoint.get("getByKey", "/orgs/:orgId/boards/by-key/:key", {
      params: { orgId: OrgId, key: Schema.String },
      success: Board,
      error: NotFound
    }),
    HttpApiEndpoint.patch("update", "/boards/:boardId", {
      params: { boardId: BoardId },
      payload: UpdateBoard,
      success: Board,
      error: [NotFound, Forbidden]
    }),
    HttpApiEndpoint.post("archive", "/boards/:boardId/archive", {
      params: { boardId: BoardId },
      success: Board,
      error: [NotFound, Forbidden]
    }),
    HttpApiEndpoint.post("restore", "/boards/:boardId/restore", {
      params: { boardId: BoardId },
      success: Board,
      error: [NotFound, Forbidden]
    })
  )
  .middleware(Authentication) {}

export class BoardMember extends Schema.Class<BoardMember>("BoardMember")({
  user: User,
  role: RoleRef,
  addedAt: Schema.Date
}) {}

export const AddBoardMember = Schema.Struct({
  userId: UserId,
  roleId: RoleId
})
export type AddBoardMember = typeof AddBoardMember.Type

export const ChangeBoardMemberRole = Schema.Struct({
  roleId: RoleId
})
export type ChangeBoardMemberRole = typeof ChangeBoardMemberRole.Type

export class BoardMembersApi extends HttpApiGroup.make("boardMembers")
  .add(
    HttpApiEndpoint.get("list", "/boards/:boardId/members", {
      params: { boardId: BoardId },
      success: Schema.Array(BoardMember),
      error: NotFound
    }),
    HttpApiEndpoint.post("add", "/boards/:boardId/members", {
      params: { boardId: BoardId },
      payload: AddBoardMember,
      success: BoardMember,
      error: [NotFound, Forbidden, Conflict]
    }),
    HttpApiEndpoint.patch("changeRole", "/boards/:boardId/members/:userId", {
      params: { boardId: BoardId, userId: UserId },
      payload: ChangeBoardMemberRole,
      success: BoardMember,
      error: [NotFound, Forbidden]
    }),
    HttpApiEndpoint.delete("remove", "/boards/:boardId/members/:userId", {
      params: { boardId: BoardId, userId: UserId },
      error: [NotFound, Forbidden]
    })
  )
  .middleware(Authentication) {}
