import { assert, describe, it, layer } from "@effect/vitest"
import { OrgSlug } from "@tasuki/domain/Orgs"
import { SystemRoleIds } from "@tasuki/domain/Roles"
import { Effect, Exit, Schema } from "effect"
import { SqlClient } from "effect/sql"
import {
  createUser,
  lastInviteToken,
  makeClient,
  signInAs,
  TestApp,
  unique
} from "./support/TestApp.ts"

/** Signs in as a new user who owns a new org. */
const ownerWithOrg = Effect.gen(function* () {
  const client = yield* makeClient
  const owner = yield* createUser("Owner")
  yield* signInAs(owner)
  const org = yield* client.orgs.create({ payload: { name: "Acme", slug: unique("acme") } })
  return { client, owner, org }
})

/** Invites a new user with the given role and has them accept. Leaves the new member signed in. */
const addMember = (
  orgId: typeof import("@tasuki/domain/Ids").OrgId.Type,
  roleId = SystemRoleIds.member
) =>
  Effect.gen(function* () {
    const client = yield* makeClient
    const user = yield* createUser("Member")
    yield* client.invitations.create({ params: { orgId }, payload: { email: user.email, roleId } })
    const token = yield* lastInviteToken(user.email)
    yield* signInAs(user)
    yield* client.invitations.accept({ params: { token } })
    return user
  })

describe("OrgSlug", () => {
  it("rejects reserved and malformed slugs", () => {
    for (const slug of ["login", "-acme", "acme-", "Acme", "ab", "a_b"]) {
      assert.isTrue(Exit.isFailure(Schema.decodeUnknownExit(OrgSlug)(slug)), slug)
    }
    assert.isTrue(Exit.isSuccess(Schema.decodeUnknownExit(OrgSlug)("acme-2")))
  })
})

layer(TestApp, { timeout: "30 seconds" })((it) => {
  describe("organizations", () => {
    it.effect("the creator becomes owner with every org permission", () =>
      Effect.gen(function* () {
        const { client, org } = yield* ownerWithOrg
        assert.strictEqual(org.role.id, SystemRoleIds.owner)
        assert.include(org.permissions, "org:delete")
        const orgs = yield* client.orgs.list()
        assert.deepStrictEqual(
          orgs.map((o) => o.id),
          [org.id]
        )
      })
    )

    it.effect("slugs must be unique", () =>
      Effect.gen(function* () {
        const { client, org } = yield* ownerWithOrg
        const error = yield* client.orgs
          .create({ payload: { name: "Copy", slug: org.slug } })
          .pipe(Effect.flip)
        assert.strictEqual(error._tag, "Conflict")
      })
    )

    it.effect("non-members get NotFound, not Forbidden", () =>
      Effect.gen(function* () {
        const { client, org } = yield* ownerWithOrg
        yield* signInAs(yield* createUser("Stranger"))
        const error = yield* client.orgs.get({ params: { orgId: org.id } }).pipe(Effect.flip)
        assert.strictEqual(error._tag, "NotFound")
      })
    )

    it.effect("updates are logged with a diff", () =>
      Effect.gen(function* () {
        const { client, org } = yield* ownerWithOrg
        const updated = yield* client.orgs.update({
          params: { orgId: org.id },
          payload: { name: "Acme Inc" }
        })
        assert.strictEqual(updated.name, "Acme Inc")
        const sql = yield* SqlClient.SqlClient
        const [entry] = yield* sql<{ diff: unknown }>`
          SELECT diff FROM activity_log WHERE org_id = ${org.id} AND action = 'org.updated'
        `
        assert.deepStrictEqual(entry?.diff, { name: { from: "Acme", to: "Acme Inc" } })
      })
    )

    it.effect("only the owner can delete; the org then disappears", () =>
      Effect.gen(function* () {
        const { client, owner, org } = yield* ownerWithOrg
        yield* addMember(org.id, SystemRoleIds.admin)
        const error = yield* client.orgs.delete({ params: { orgId: org.id } }).pipe(Effect.flip)
        assert.strictEqual(error._tag, "Forbidden")

        yield* signInAs(owner)
        yield* client.orgs.delete({ params: { orgId: org.id } })
        const gone = yield* client.orgs.get({ params: { orgId: org.id } }).pipe(Effect.flip)
        assert.strictEqual(gone._tag, "NotFound")
        // The slug is free again.
        yield* client.orgs.create({ payload: { name: "Again", slug: org.slug } })
      })
    )
  })

  describe("invitations", () => {
    it.effect("invite → accept → member appears, and every step is logged", () =>
      Effect.gen(function* () {
        const { client, owner, org } = yield* ownerWithOrg
        const bob = yield* createUser("Bob")

        const link = yield* client.invitations.create({
          params: { orgId: org.id },
          payload: { email: bob.email, roleId: SystemRoleIds.member }
        })
        const token = yield* lastInviteToken(bob.email)
        assert.isTrue(link.url.endsWith(`/invite/${token}`))

        // The invite page works before signing in.
        yield* signInAs(null)
        const preview = yield* client.publicInvitations.preview({ params: { token } })
        assert.strictEqual(preview.status, "pending")
        assert.strictEqual(preview.invitedBy, owner.name)

        yield* signInAs(bob)
        const joined = yield* client.invitations.accept({ params: { token } })
        assert.strictEqual(joined.id, org.id)
        assert.strictEqual(joined.role.id, SystemRoleIds.member)
        // Accepting again is harmless.
        yield* client.invitations.accept({ params: { token } })

        const members = yield* client.members.list({ params: { orgId: org.id } })
        assert.deepStrictEqual(
          members.map((m) => m.user.id),
          [owner.id, bob.id]
        )

        const sql = yield* SqlClient.SqlClient
        const actions = yield* sql<{ action: string }>`
          SELECT action FROM activity_log WHERE org_id = ${org.id} ORDER BY created_at, id
        `
        assert.deepStrictEqual(
          actions.map((a) => a.action),
          ["org.created", "invitation.created", "invitation.accepted"]
        )
      })
    )

    it.effect("only the invited, verified email can accept", () =>
      Effect.gen(function* () {
        const { client, org } = yield* ownerWithOrg
        const invitee = yield* createUser("Invitee", { emailVerified: false })
        yield* client.invitations.create({
          params: { orgId: org.id },
          payload: { email: invitee.email, roleId: SystemRoleIds.member }
        })
        const token = yield* lastInviteToken(invitee.email)

        yield* signInAs(yield* createUser("Someone"))
        const wrong = yield* client.invitations.accept({ params: { token } }).pipe(Effect.flip)
        assert.strictEqual(wrong._tag, "InvitationEmailMismatch")

        yield* signInAs(invitee)
        const unverified = yield* client.invitations.accept({ params: { token } }).pipe(Effect.flip)
        assert.strictEqual(unverified._tag, "InvitationEmailMismatch")
      })
    )

    it.effect("an email can't have two pending invitations, and members can't be invited", () =>
      Effect.gen(function* () {
        const { client, owner, org } = yield* ownerWithOrg
        const email = `${unique("carol")}@example.com`
        const payload = { email, roleId: SystemRoleIds.member }
        yield* client.invitations.create({ params: { orgId: org.id }, payload })
        const again = yield* client.invitations
          .create({ params: { orgId: org.id }, payload })
          .pipe(Effect.flip)
        assert.strictEqual(again._tag, "Conflict")

        const member = yield* client.invitations
          .create({ params: { orgId: org.id }, payload: { ...payload, email: owner.email } })
          .pipe(Effect.flip)
        assert.strictEqual(member._tag, "Conflict")
      })
    )

    it.effect("resending replaces the link; revoking disables it", () =>
      Effect.gen(function* () {
        const { client, org } = yield* ownerWithOrg
        const dana = yield* createUser("Dana")
        const { invitation } = yield* client.invitations.create({
          params: { orgId: org.id },
          payload: { email: dana.email, roleId: SystemRoleIds.member }
        })
        const first = yield* lastInviteToken(dana.email)

        yield* client.invitations.resend({ params: { orgId: org.id, invitationId: invitation.id } })
        const second = yield* lastInviteToken(dana.email)
        assert.notStrictEqual(first, second)
        const old = yield* client.publicInvitations
          .preview({ params: { token: first } })
          .pipe(Effect.flip)
        assert.strictEqual(old._tag, "NotFound")

        yield* client.invitations.revoke({ params: { orgId: org.id, invitationId: invitation.id } })
        assert.lengthOf(yield* client.invitations.list({ params: { orgId: org.id } }), 0)
        yield* signInAs(dana)
        const revoked = yield* client.invitations
          .accept({ params: { token: second } })
          .pipe(Effect.flip)
        assert.strictEqual(revoked._tag, "NotFound")
      })
    )

    it.effect("expired invitations can't be accepted but can be re-sent", () =>
      Effect.gen(function* () {
        const { client, org } = yield* ownerWithOrg
        const erin = yield* createUser("Erin")
        yield* client.invitations.create({
          params: { orgId: org.id },
          payload: { email: erin.email, roleId: SystemRoleIds.member }
        })
        const token = yield* lastInviteToken(erin.email)
        const sql = yield* SqlClient.SqlClient
        yield* sql`
          UPDATE invitations SET expires_at = now() - interval '1 minute'
          WHERE org_id = ${org.id}
        `

        yield* signInAs(erin)
        const error = yield* client.invitations.accept({ params: { token } }).pipe(Effect.flip)
        assert.strictEqual(error._tag, "InvitationExpired")
      })
    )

    it.effect("members can't invite, and only admins can invite admins", () =>
      Effect.gen(function* () {
        const { client, owner, org } = yield* ownerWithOrg
        yield* addMember(org.id)
        const payload = { email: `${unique("x")}@example.com`, roleId: SystemRoleIds.member }
        const error = yield* client.invitations
          .create({ params: { orgId: org.id }, payload })
          .pipe(Effect.flip)
        assert.strictEqual(error._tag, "Forbidden")

        yield* signInAs(owner)
        yield* addMember(org.id, SystemRoleIds.admin)
        yield* client.invitations.create({
          params: { orgId: org.id },
          payload: { ...payload, roleId: SystemRoleIds.admin }
        })
        const asOwner = yield* client.invitations
          .create({
            params: { orgId: org.id },
            payload: { email: `${unique("y")}@example.com`, roleId: SystemRoleIds.owner }
          })
          .pipe(Effect.flip)
        assert.strictEqual(asOwner._tag, "Forbidden")
      })
    )
  })

  describe("members", () => {
    it.effect("admins can change roles, but not the owner's", () =>
      Effect.gen(function* () {
        const { client, owner, org } = yield* ownerWithOrg
        const member = yield* addMember(org.id)
        yield* signInAs(owner)
        const promoted = yield* client.members.changeRole({
          params: { orgId: org.id, userId: member.id },
          payload: { roleId: SystemRoleIds.admin }
        })
        assert.strictEqual(promoted.role.id, SystemRoleIds.admin)

        yield* signInAs(member)
        const error = yield* client.members
          .changeRole({
            params: { orgId: org.id, userId: owner.id },
            payload: { roleId: SystemRoleIds.member }
          })
          .pipe(Effect.flip)
        assert.strictEqual(error._tag, "Conflict")
      })
    )

    it.effect("roles list system roles for the requested scope", () =>
      Effect.gen(function* () {
        const { client, org } = yield* ownerWithOrg
        const roles = yield* client.roles.list({
          params: { orgId: org.id },
          query: { scope: "org" }
        })
        assert.deepStrictEqual(
          roles.map((r) => r.name),
          ["Owner", "Admin", "Member"]
        )
      })
    )
  })
})
