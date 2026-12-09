import { Schema } from "effect"
import { HttpApiEndpoint, HttpApiGroup } from "effect/http-api"
import { Authentication } from "./Auth.ts"
import { Conflict, Forbidden, NotFound } from "./Errors.ts"
import { InvitationId, OrgId, RoleId } from "./Ids.ts"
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

/** A pending invitation, as shown to org admins. */
export class Invitation extends Schema.Class<Invitation>("Invitation")({
  id: InvitationId,
  email: Schema.String,
  role: RoleRef,
  invitedBy: InvitedBy,
  createdAt: Schema.Date,
  expiresAt: Schema.Date
}) {}

export const CreateInvitation = Schema.Struct({
  email: Email,
  roleId: RoleId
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
      error: [NotFound, Forbidden, Conflict]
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

/** Unauthenticated: the invite page shows who invited you before you sign in. */
export class InvitationPreviewApi extends HttpApiGroup.make("invitationPreview").add(
  HttpApiEndpoint.get("get", "/invitations/:token", {
    params: token,
    success: InvitationPreview,
    error: NotFound
  })
) {}
