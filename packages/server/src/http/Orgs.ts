import { TasukiApi } from "@tasuki/domain/Api"
import { Effect } from "effect"
import { HttpApiBuilder } from "effect/http-api"
import { Invitations } from "../services/Invitations.ts"
import { Members } from "../services/Members.ts"
import { Orgs } from "../services/Orgs.ts"
import { Roles } from "../services/Roles.ts"

export const OrgsHandlers = HttpApiBuilder.group(
  TasukiApi,
  "orgs",
  Effect.fn(function* (handlers) {
    const orgs = yield* Orgs
    return handlers.handleAll({
      list: () => orgs.list,
      create: ({ payload }) => orgs.create(payload),
      get: ({ params }) => orgs.get(params.orgId),
      update: ({ params, payload }) => orgs.update(params.orgId, payload),
      delete: ({ params }) => orgs.delete(params.orgId)
    })
  })
)

export const MembersHandlers = HttpApiBuilder.group(
  TasukiApi,
  "members",
  Effect.fn(function* (handlers) {
    const members = yield* Members
    return handlers.handleAll({
      list: ({ params }) => members.list(params.orgId),
      changeRole: ({ params, payload }) =>
        members.changeRole(params.orgId, params.userId, payload.roleId)
    })
  })
)

export const RolesHandlers = HttpApiBuilder.group(
  TasukiApi,
  "roles",
  Effect.fn(function* (handlers) {
    const roles = yield* Roles
    return handlers.handleAll({
      list: ({ params, query }) => roles.list(params.orgId, query.scope),
      create: ({ params, payload }) => roles.create(params.orgId, payload),
      update: ({ params, payload }) => roles.update(params.orgId, params.roleId, payload),
      delete: ({ params, query }) =>
        roles.delete(params.orgId, params.roleId, query.replacementRoleId)
    })
  })
)

export const InvitationsHandlers = HttpApiBuilder.group(
  TasukiApi,
  "invitations",
  Effect.fn(function* (handlers) {
    const invitations = yield* Invitations
    return handlers.handleAll({
      list: ({ params }) => invitations.list(params.orgId),
      create: ({ params, payload }) => invitations.create(params.orgId, payload),
      resend: ({ params }) => invitations.resend(params.orgId, params.invitationId),
      revoke: ({ params }) => invitations.revoke(params.orgId, params.invitationId),
      accept: ({ params }) => invitations.accept(params.token)
    })
  })
)

export const PublicInvitationsHandlers = HttpApiBuilder.group(
  TasukiApi,
  "publicInvitations",
  Effect.fn(function* (handlers) {
    const invitations = yield* Invitations
    return handlers.handleAll({
      preview: ({ params }) => invitations.preview(params.token),
      signUp: ({ params, payload }) => invitations.signUp(params.token, payload)
    })
  })
)

/** Handlers for all org-related groups. */
export const OrgHandlers = [
  OrgsHandlers,
  MembersHandlers,
  RolesHandlers,
  InvitationsHandlers,
  PublicInvitationsHandlers
] as const
