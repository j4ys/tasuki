import { Schema } from "effect"
import { HttpApiEndpoint, HttpApiGroup } from "effect/http-api"
import { Authentication } from "./Auth.ts"
import { Conflict, Forbidden, NotFound, ValidationError } from "./Errors.ts"
import { BoardId, LabelId, StatusId } from "./Ids.ts"

/**
 * Colors for statuses and labels. The web app maps each to a foreground and
 * background pair from the design, so stored values never depend on a theme.
 */
export const Colors = [
  "gray",
  "blue",
  "orange",
  "violet",
  "green",
  "red",
  "yellow",
  "pink"
] as const
export const Color = Schema.Literals(Colors)
export type Color = typeof Color.Type

/** What a status means, whatever it's called: not started, under way, or finished. */
export const StatusCategory = Schema.Literals(["todo", "in_progress", "done"])
export type StatusCategory = typeof StatusCategory.Type

const Name = Schema.String.check(
  Schema.isTrimmed({ message: "Remove leading and trailing spaces" }),
  Schema.isBetweenLength(1, 40, { message: "Must be 1 to 40 characters" })
)

/** A board column. */
export class Status extends Schema.Class<Status>("Status")({
  id: StatusId,
  name: Schema.String,
  category: StatusCategory,
  color: Color,
  position: Schema.Int
}) {}

export const CreateStatus = Schema.Struct({
  name: Name,
  category: StatusCategory,
  color: Color
})
export type CreateStatus = typeof CreateStatus.Type

export const UpdateStatus = Schema.Struct({
  name: Schema.optional(Name),
  category: Schema.optional(StatusCategory),
  color: Schema.optional(Color)
})
export type UpdateStatus = typeof UpdateStatus.Type

/** Every status of the board, in the new order. */
export const ReorderStatuses = Schema.Struct({
  statusIds: Schema.Array(StatusId)
})
export type ReorderStatuses = typeof ReorderStatuses.Type

/**
 * Each board keeps at least one status per category. Deleting a status that
 * has tasks needs `moveTo`, the status they move to.
 */
export class StatusesApi extends HttpApiGroup.make("statuses")
  .add(
    HttpApiEndpoint.get("list", "/boards/:boardId/statuses", {
      params: { boardId: BoardId },
      success: Schema.Array(Status),
      error: NotFound
    }),
    HttpApiEndpoint.post("create", "/boards/:boardId/statuses", {
      params: { boardId: BoardId },
      payload: CreateStatus,
      success: Status,
      error: [NotFound, Forbidden, Conflict]
    }),
    HttpApiEndpoint.patch("update", "/boards/:boardId/statuses/:statusId", {
      params: { boardId: BoardId, statusId: StatusId },
      payload: UpdateStatus,
      success: Status,
      error: [NotFound, Forbidden, Conflict]
    }),
    HttpApiEndpoint.put("reorder", "/boards/:boardId/statuses", {
      params: { boardId: BoardId },
      payload: ReorderStatuses,
      success: Schema.Array(Status),
      error: [NotFound, Forbidden, ValidationError]
    }),
    HttpApiEndpoint.delete("delete", "/boards/:boardId/statuses/:statusId", {
      params: { boardId: BoardId, statusId: StatusId },
      query: { moveTo: Schema.optional(StatusId) },
      error: [NotFound, Forbidden, Conflict]
    })
  )
  .middleware(Authentication) {}

export class Label extends Schema.Class<Label>("Label")({
  id: LabelId,
  name: Schema.String,
  color: Color
}) {}

export const CreateLabel = Schema.Struct({
  name: Name,
  color: Color
})
export type CreateLabel = typeof CreateLabel.Type

export const UpdateLabel = Schema.Struct({
  name: Schema.optional(Name),
  color: Schema.optional(Color)
})
export type UpdateLabel = typeof UpdateLabel.Type

/**
 * Anyone who can edit tasks can create labels while tagging; renaming,
 * recoloring and deleting them is board configuration (`board:update`).
 */
export class LabelsApi extends HttpApiGroup.make("labels")
  .add(
    HttpApiEndpoint.get("list", "/boards/:boardId/labels", {
      params: { boardId: BoardId },
      success: Schema.Array(Label),
      error: NotFound
    }),
    HttpApiEndpoint.post("create", "/boards/:boardId/labels", {
      params: { boardId: BoardId },
      payload: CreateLabel,
      success: Label,
      error: [NotFound, Forbidden, Conflict]
    }),
    HttpApiEndpoint.patch("update", "/boards/:boardId/labels/:labelId", {
      params: { boardId: BoardId, labelId: LabelId },
      payload: UpdateLabel,
      success: Label,
      error: [NotFound, Forbidden, Conflict]
    }),
    HttpApiEndpoint.delete("delete", "/boards/:boardId/labels/:labelId", {
      params: { boardId: BoardId, labelId: LabelId },
      error: [NotFound, Forbidden]
    })
  )
  .middleware(Authentication) {}
