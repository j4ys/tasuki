import { createHash, randomBytes } from "node:crypto"
import { CurrentUser, type UserId } from "@tasuki/domain/Auth"
import { Conflict, Forbidden, NotFound } from "@tasuki/domain/Errors"
import type { InvitationId, OrgId, RoleId } from "@tasuki/domain/Ids"
import {
  type CreateInvitation,
  Invitation,
  InvitationEmailMismatch,
  InvitationExpired,
  InvitationLink,
  InvitationPreview,
  type InvitationSignUp,
  type InvitationStatus,
  InvitationTtlDays,
  InvitedBy
} from "@tasuki/domain/Invitations"
import type { MyOrg } from "@tasuki/domain/Orgs"
import { RoleRef, SystemRoleIds } from "@tasuki/domain/Roles"
import { Context, Effect, Layer, Option } from "effect"
import { SqlClient } from "effect/sql"
import { AuthConfig } from "../AuthConfig.ts"
import { isUniqueViolation } from "../Database.ts"
import { Accounts } from "./Accounts.ts"
import { Audit } from "./Audit.ts"
import { Authz, isOrgAdmin, type OrgAccess } from "./Authz.ts"
import { Mailer } from "./Mailer.ts"
import { Orgs } from "./Orgs.ts"
import { Roles } from "./Roles.ts"

/** A random, URL-safe token for the invite link, and the hash that is stored. */
const newToken = () => {
  const token = randomBytes(32).toString("base64url")
  return { token, hash: hashToken(token) }
}
const hashToken = (token: string) => createHash("sha256").update(token).digest()

interface InvitationRow {
  readonly id: InvitationId
  readonly orgId: OrgId
  readonly orgName: string
  readonly email: string
  readonly roleId: RoleId
  readonly roleName: string
  readonly inviterName: string
  readonly inviterEmail: string
  readonly createdAt: Date
  readonly expiresAt: Date
  readonly acceptedAt: Date | null
  readonly acceptedBy: UserId | null
  readonly revokedAt: Date | null
}

const toInvitation = (row: InvitationRow) =>
  new Invitation({
    id: row.id,
    email: row.email,
    role: new RoleRef({ id: row.roleId, name: row.roleName }),
    invitedBy: new InvitedBy({ name: row.inviterName, email: row.inviterEmail }),
    createdAt: row.createdAt,
    expiresAt: row.expiresAt
  })

const statusOf = (row: InvitationRow, now: Date): InvitationStatus =>
  row.revokedAt !== null
    ? "revoked"
    : row.acceptedAt !== null
      ? "accepted"
      : row.expiresAt <= now
        ? "expired"
        : "pending"

export class Invitations extends Context.Service<
  Invitations,
  {
    /** Open (not accepted or revoked) invitations, including expired ones. */
    readonly list: (
      orgId: OrgId
    ) => Effect.Effect<ReadonlyArray<Invitation>, NotFound | Forbidden, CurrentUser>
    readonly create: (
      orgId: OrgId,
      input: CreateInvitation
    ) => Effect.Effect<InvitationLink, NotFound | Forbidden | Conflict, CurrentUser>
    /** Issues a new link (the old one stops working) and restarts the expiry. */
    readonly resend: (
      orgId: OrgId,
      invitationId: InvitationId
    ) => Effect.Effect<InvitationLink, NotFound | Forbidden, CurrentUser>
    readonly revoke: (
      orgId: OrgId,
      invitationId: InvitationId
    ) => Effect.Effect<void, NotFound | Forbidden, CurrentUser>
    /** Public details for the invite page. */
    readonly preview: (token: string) => Effect.Effect<InvitationPreview, NotFound>
    readonly accept: (
      token: string
    ) => Effect.Effect<MyOrg, NotFound | InvitationExpired | InvitationEmailMismatch, CurrentUser>
    /**
     * Creates a password account for the invited email. The email counts as
     * verified, since the token only reaches the invitee through that inbox.
     */
    readonly signUp: (
      token: string,
      input: InvitationSignUp
    ) => Effect.Effect<void, NotFound | InvitationExpired | Conflict>
  }
>()("tasuki/server/Invitations") {
  static readonly layer = Layer.effect(
    Invitations,
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient
      const authz = yield* Authz
      const roles = yield* Roles
      const orgs = yield* Orgs
      const audit = yield* Audit
      const mailer = yield* Mailer
      const accounts = yield* Accounts
      const { baseUrl } = yield* AuthConfig

      const linkFor = (token: string) => `${baseUrl}/invite/${token}`

      const select = sql`
        SELECT i.id, i.org_id, o.name AS org_name, i.email,
               r.id AS role_id, r.name AS role_name,
               u.name AS inviter_name, u.email AS inviter_email,
               i.created_at, i.expires_at, i.accepted_at, i.accepted_by, i.revoked_at
        FROM invitations i
        JOIN organizations o ON o.id = i.org_id AND o.deleted_at IS NULL
        JOIN roles r ON r.id = i.role_id
        JOIN users u ON u.id = i.invited_by
      `

      const findOpen = (orgId: OrgId, invitationId: InvitationId) =>
        sql<InvitationRow>`
          ${select}
          WHERE i.org_id = ${orgId} AND i.id = ${invitationId}
            AND i.accepted_at IS NULL AND i.revoked_at IS NULL
        `.pipe(
          Effect.orDie,
          Effect.flatMap(([row]) =>
            row
              ? Effect.succeed(row)
              : Effect.fail(new NotFound({ message: "Invitation not found" }))
          )
        )

      /** Emails the link. A failure is logged, not returned: the inviter also gets the link. */
      const sendEmail = (row: InvitationRow, token: string) =>
        mailer
          .send({
            to: row.email,
            subject: `${row.inviterName} invited you to ${row.orgName} on Tasuki`,
            text: [
              `${row.inviterName} (${row.inviterEmail}) invited you to join ${row.orgName} on Tasuki as ${row.roleName}.`,
              "",
              `Accept the invitation: ${linkFor(token)}`,
              "",
              `The link expires in ${InvitationTtlDays} days. If you weren't expecting this, you can ignore this email.`
            ].join("\n")
          })
          .pipe(
            Effect.catch((error) =>
              Effect.logWarning("Failed to send invitation email", { to: row.email, error })
            )
          )

      /** Only owners and admins can hand out the Admin role; nobody can invite an owner. */
      const checkGrantable = (access: OrgAccess, roleId: RoleId) =>
        Effect.gen(function* () {
          if (roleId === SystemRoleIds.owner) {
            return yield* new Forbidden({ message: "An organization has exactly one owner." })
          }
          if (roleId === SystemRoleIds.admin && !isOrgAdmin(access)) {
            return yield* new Forbidden({ message: "Only owners and admins can invite admins." })
          }
          const role = yield* roles.find(access.orgId, roleId, "org")
          if (Option.isNone(role)) return yield* new NotFound({ message: "Role not found" })
        })

      const list = Effect.fn("Invitations.list")(function* (orgId: OrgId) {
        yield* authz.requireOrg(orgId, "org:invite")
        const rows = yield* sql<InvitationRow>`
          ${select}
          WHERE i.org_id = ${orgId} AND i.accepted_at IS NULL AND i.revoked_at IS NULL
          ORDER BY i.created_at DESC
        `.pipe(Effect.orDie)
        return rows.map(toInvitation)
      })

      const create = Effect.fn("Invitations.create")(function* (
        orgId: OrgId,
        input: CreateInvitation
      ) {
        const access = yield* authz.requireOrg(orgId, "org:invite")
        yield* checkGrantable(access, input.roleId)
        const email = input.email.trim()
        const { token, hash } = newToken()

        const id = yield* sql
          .withTransaction(
            Effect.gen(function* () {
              const [member] = yield* sql`
                SELECT 1 FROM org_members m JOIN users u ON u.id = m.user_id
                WHERE m.org_id = ${orgId} AND u.email = ${email}
              `
              if (member) {
                return yield* new Conflict({ message: `${email} is already a member.` })
              }
              // An expired invitation can be replaced; a live one must be resent instead.
              const [open] = yield* sql<{ id: InvitationId; expiresAt: Date }>`
                SELECT id, expires_at FROM invitations
                WHERE org_id = ${orgId} AND email = ${email}
                  AND accepted_at IS NULL AND revoked_at IS NULL
                FOR UPDATE
              `
              if (open && open.expiresAt > new Date()) {
                return yield* new Conflict({
                  message: `${email} already has a pending invitation. Resend it instead.`
                })
              }
              if (open) {
                yield* sql`UPDATE invitations SET revoked_at = now() WHERE id = ${open.id}`
              }

              const [row] = yield* sql<{ id: InvitationId }>`
                INSERT INTO invitations (org_id, email, role_id, token_hash, invited_by, expires_at)
                VALUES (${orgId}, ${email}, ${input.roleId}, ${hash}, ${access.userId},
                        now() + make_interval(days => ${InvitationTtlDays}))
                RETURNING id
              `
              if (!row) return yield* Effect.die("INSERT returned no row")
              yield* audit.log({
                orgId,
                actorId: access.userId,
                entityType: "invitation",
                entityId: row.id,
                action: "invitation.created",
                diff: { email, roleId: input.roleId }
              })
              return row.id
            })
          )
          .pipe(
            Effect.catchTag("SqlError", (error) =>
              // Two admins inviting the same address at the same moment.
              isUniqueViolation(error)
                ? Effect.fail(
                    new Conflict({ message: `${email} already has a pending invitation.` })
                  )
                : Effect.die(error)
            )
          )

        const row = yield* findOpen(orgId, id).pipe(Effect.orDie)
        yield* sendEmail(row, token)
        return new InvitationLink({ invitation: toInvitation(row), url: linkFor(token) })
      })

      const resend = Effect.fn("Invitations.resend")(function* (
        orgId: OrgId,
        invitationId: InvitationId
      ) {
        const access = yield* authz.requireOrg(orgId, "org:invite")
        yield* findOpen(orgId, invitationId)
        const { token, hash } = newToken()
        yield* sql
          .withTransaction(
            Effect.gen(function* () {
              yield* sql`
                UPDATE invitations SET
                  token_hash = ${hash},
                  expires_at = now() + make_interval(days => ${InvitationTtlDays})
                WHERE id = ${invitationId}
              `
              yield* audit.log({
                orgId,
                actorId: access.userId,
                entityType: "invitation",
                entityId: invitationId,
                action: "invitation.resent"
              })
            })
          )
          .pipe(Effect.orDie)
        const row = yield* findOpen(orgId, invitationId).pipe(Effect.orDie)
        yield* sendEmail(row, token)
        return new InvitationLink({ invitation: toInvitation(row), url: linkFor(token) })
      })

      const revoke = Effect.fn("Invitations.revoke")(function* (
        orgId: OrgId,
        invitationId: InvitationId
      ) {
        const access = yield* authz.requireOrg(orgId, "org:invite")
        const row = yield* findOpen(orgId, invitationId)
        yield* sql
          .withTransaction(
            Effect.gen(function* () {
              yield* sql`UPDATE invitations SET revoked_at = now() WHERE id = ${invitationId}`
              yield* audit.log({
                orgId,
                actorId: access.userId,
                entityType: "invitation",
                entityId: invitationId,
                action: "invitation.revoked",
                diff: { email: row.email }
              })
            })
          )
          .pipe(Effect.orDie)
      })

      const findByToken = (token: string, lock: boolean) =>
        sql<InvitationRow>`
          ${select}
          WHERE i.token_hash = ${hashToken(token)}
          ${lock ? sql`FOR UPDATE OF i` : sql``}
        `.pipe(
          Effect.orDie,
          Effect.flatMap(([row]) =>
            row
              ? Effect.succeed(row)
              : Effect.fail(new NotFound({ message: "Invitation not found" }))
          )
        )

      const preview = Effect.fn("Invitations.preview")(function* (token: string) {
        const row = yield* findByToken(token, false)
        return new InvitationPreview({
          orgName: row.orgName,
          invitedBy: row.inviterName,
          email: row.email,
          role: row.roleName,
          status: statusOf(row, new Date()),
          expiresAt: row.expiresAt
        })
      })

      const accept = Effect.fn("Invitations.accept")(function* (token: string) {
        const user = yield* CurrentUser
        const orgId = yield* sql
          .withTransaction(
            Effect.gen(function* () {
              const row = yield* findByToken(token, true)
              const status = statusOf(row, new Date())
              // Accepting twice (e.g. a double click) is fine; anyone else gets NotFound.
              if (status === "accepted" && row.acceptedBy === user.id) return row.orgId
              if (status === "accepted" || status === "revoked") {
                return yield* new NotFound({ message: "This invitation is no longer valid." })
              }
              if (status === "expired") {
                return yield* new InvitationExpired({
                  message: "This invitation has expired. Ask for a new one."
                })
              }

              const [account] = yield* sql<{ email: string; emailVerified: boolean }>`
                SELECT email, email_verified FROM users WHERE id = ${user.id}
              `
              const matches =
                account?.emailVerified === true &&
                account.email.toLowerCase() === row.email.toLowerCase()
              if (!matches) {
                return yield* new InvitationEmailMismatch({
                  message: `This invitation was sent to ${row.email}. Sign in with an account that uses that verified email.`,
                  invitedEmail: row.email
                })
              }

              // Someone who is already a member keeps their current role.
              const joined = yield* sql`
                INSERT INTO org_members (org_id, user_id, role_id)
                VALUES (${row.orgId}, ${user.id}, ${row.roleId})
                ON CONFLICT (org_id, user_id) DO NOTHING
                RETURNING user_id
              `
              yield* sql`
                UPDATE invitations SET accepted_at = now(), accepted_by = ${user.id}
                WHERE id = ${row.id}
              `
              yield* audit.log({
                orgId: row.orgId,
                actorId: user.id,
                entityType: "invitation",
                entityId: row.id,
                action: "invitation.accepted",
                diff: { email: row.email, role: row.roleName, joined: joined.length > 0 }
              })
              return row.orgId
            })
          )
          .pipe(Effect.catchTag("SqlError", Effect.die))
        return yield* orgs.forUser(orgId, user.id).pipe(Effect.orDie)
      })

      const signUp = Effect.fn("Invitations.signUp")(function* (
        token: string,
        input: InvitationSignUp
      ) {
        const row = yield* findByToken(token, false)
        const status = statusOf(row, new Date())
        if (status === "expired") {
          return yield* new InvitationExpired({
            message: "This invitation has expired. Ask for a new one."
          })
        }
        if (status !== "pending") {
          return yield* new NotFound({ message: "This invitation is no longer valid." })
        }
        const [existing] = yield* sql`SELECT 1 FROM users WHERE email = ${row.email}`.pipe(
          Effect.orDie
        )
        if (existing) {
          return yield* new Conflict({
            message: `There's already an account for ${row.email}. Sign in instead.`
          })
        }

        const userId = yield* accounts.createPasswordAccount({
          email: row.email,
          name: input.name,
          username: input.username,
          password: input.password
        })
        yield* sql`
          UPDATE users SET email_verified = true, updated_at = now() WHERE id = ${userId}
        `.pipe(Effect.orDie)
        yield* audit.log({
          orgId: row.orgId,
          actorId: userId,
          entityType: "invitation",
          entityId: row.id,
          action: "invitation.account_created",
          diff: { email: row.email, method: "password" }
        })
      })

      return Invitations.of({ list, create, resend, revoke, preview, accept, signUp })
    })
  )
}
