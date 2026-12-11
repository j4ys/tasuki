import { Schema } from "effect"
import { HttpApiEndpoint, HttpApiGroup } from "effect/http-api"
import { Authentication, Password, Username } from "./Auth.ts"
import { Conflict, Forbidden, NotFound, ValidationError } from "./Errors.ts"
import { BoardId, InvitationId, OrgId, RoleId } from "./Ids.ts"
import { MyOrg } from "./Orgs.ts"
import { RoleRef } from "./Roles.ts"

export const Email = Schema.String.check(
  Schema.isPattern(/^[^\s@]+@[^\s@]+\.[^\s@]+$/, { message: "Enter a valid email address" }),
  Schema.isMaxLength(254, { message: "Must be at most 254 characters" })
)

/** How long an invitation link stays valid. */
export const InvitationTtlDays = 7

export class InvitationExpired extends Schema.TaggedError<InvitationExpired>()(
  "InvitationExpired",
  { message: Schema.String },
  { httpApiStatus: 410 }
) {}

/** The signed-in user's verified email isn't the one the invitation was sent to. */
export class InvitationEmailMismatch extends Schema.TaggedError<InvitationEmailMismatch>()(
  "InvitationEmailMismatch",
  { message: Schema.String, invitedEmail: Schema.String },
  { httpApiStatus: 403 }
) {}

export class InvitedBy extends Schema.Class<InvitedBy>("InvitedBy")({
  name: Schema.String,
  email: Schema.String
}) {}

/** A board the invitee is added to on accepting, and their role there. */
export class InvitationBoard extends Schema.Class<InvitationBoard>("InvitationBoard")({
  id: BoardId,
  name: Schema.String,
  key: Schema.String,
  role: RoleRef
}) {}

/** A pending invitation, as shown to org admins. */
export class Invitation extends Schema.Class<Invitation>("Invitation")({
  id: InvitationId,
  email: Schema.String,
  role: RoleRef,
  boards: Schema.Array(InvitationBoard),
  invitedBy: InvitedBy,
  createdAt: Schema.Date,
  expiresAt: Schema.Date
}) {}

export const BoardGrant = Schema.Struct({
  boardId: BoardId,
  roleId: RoleId
})
export type BoardGrant = typeof BoardGrant.Type

export const CreateInvitation = Schema.Struct({
  email: Email,
  roleId: RoleId,
  /** Boards to add the invitee to on accepting. The inviter must manage each board's members. */
  boards: Schema.optional(Schema.Array(BoardGrant))
})
export type CreateInvitation = typeof CreateInvitation.Type

/**
 * Returned when an invitation is created or resent. The link is shown once to
 * the inviter (it's also emailed), since only a hash of its token is stored.
 */
export class InvitationLink extends Schema.Class<InvitationLink>("InvitationLink")({
  invitation: Invitation,
  url: Schema.String
}) {}

export const InvitationStatus = Schema.Literals(["pending", "expired", "accepted", "revoked"])
export type InvitationStatus = typeof InvitationStatus.Type

/** What the invitee sees on the invite page, before signing in. */
export class InvitationPreview extends Schema.Class<InvitationPreview>("InvitationPreview")({
  orgName: Schema.String,
  invitedBy: Schema.String,
  email: Schema.String,
  role: Schema.String,
  status: InvitationStatus,
  expiresAt: Schema.Date
}) {}

/** Creates a password account for the invited email (see `PublicInvitationsApi.signUp`). */
export const InvitationSignUp = Schema.Struct({
  name: Schema.String.check(
    Schema.isTrimmed({ message: "Remove leading and trailing spaces" }),
    Schema.isBetweenLength(1, 80, { message: "Must be 1 to 80 characters" })
  ),
  username: Username,
  password: Password
})
export type InvitationSignUp = typeof InvitationSignUp.Type

const token = { token: Schema.String }

export class InvitationsApi extends HttpApiGroup.make("invitations")
  .add(
    HttpApiEndpoint.get("list", "/orgs/:orgId/invitations", {
      params: { orgId: OrgId },
      success: Schema.Array(Invitation),
      error: [NotFound, Forbidden]
    }),
    HttpApiEndpoint.post("create", "/orgs/:orgId/invitations", {
      params: { orgId: OrgId },
      payload: CreateInvitation,
      success: InvitationLink,
      error: [NotFound, Forbidden, Conflict, ValidationError]
    }),
    HttpApiEndpoint.post("resend", "/orgs/:orgId/invitations/:invitationId/resend", {
      params: { orgId: OrgId, invitationId: InvitationId },
      success: InvitationLink,
      error: [NotFound, Forbidden]
    }),
    HttpApiEndpoint.delete("revoke", "/orgs/:orgId/invitations/:invitationId", {
      params: { orgId: OrgId, invitationId: InvitationId },
      error: [NotFound, Forbidden]
    }),
    HttpApiEndpoint.post("accept", "/invitations/:token/accept", {
      params: token,
      success: MyOrg,
      error: [NotFound, InvitationExpired, InvitationEmailMismatch]
    })
  )
  .middleware(Authentication) {}

/** Unauthenticated: used by the invite page before the invitee has signed in. */
export class PublicInvitationsApi extends HttpApiGroup.make("publicInvitations").add(
  HttpApiEndpoint.get("preview", "/invitations/:token", {
    params: token,
    success: InvitationPreview,
    error: NotFound
  }),
  // Creates a password account for the invited email, already verified:
  // opening the emailed link proves the address. The client then signs in
  // and accepts the invitation as usual.
  HttpApiEndpoint.post("signUp", "/invitations/:token/sign-up", {
    params: token,
    payload: InvitationSignUp,
    error: [NotFound, InvitationExpired, Conflict]
  })
) {}
