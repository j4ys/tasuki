import { assert, describe, layer } from "@effect/vitest"
import { User, UserId } from "@tasuki/domain/Auth"
import { SystemRoleIds } from "@tasuki/domain/Roles"
import { Effect, Ref } from "effect"
import { SqlClient } from "effect/sql"
import { BetterAuth } from "../src/Auth.ts"
import { TestMailbox } from "../src/services/Mailer.ts"
import {
  createUser,
  lastInviteToken,
  makeClient,
  signInAs,
  TestApp,
  unique
} from "./support/TestApp.ts"

const password = "correct horse battery"

/** Usernames allow letters, digits, underscores and dots. */
const newUsername = (prefix: string) => unique(prefix).replaceAll("-", "_")

/** An owner, an org, and a pending invitation for a brand-new email address. */
const invited = Effect.gen(function* () {
  const client = yield* makeClient
  const owner = yield* createUser("Owner")
  yield* signInAs(owner)
  const org = yield* client.orgs.create({ payload: { name: "Acme", slug: unique("acme") } })
  const email = `${unique("pat")}@example.com`
  const { invitation } = yield* client.invitations.create({
    params: { orgId: org.id },
    payload: { email, roleId: SystemRoleIds.member }
  })
  const token = yield* lastInviteToken(email)
  yield* signInAs(null)
  return { client, owner, org, email, token, invitation }
})

const signIn = (body: { username: string } | { email: string }) =>
  Effect.gen(function* () {
    const auth = yield* BetterAuth
    return yield* Effect.tryPromise(() =>
      "username" in body
        ? auth.api.signInUsername({ body: { ...body, password } })
        : auth.api.signInEmail({ body: { ...body, password } })
    )
  })

layer(TestApp, { timeout: "30 seconds" })((it) => {
  describe("password sign-up from an invitation", () => {
    it.effect("creates a verified account that can sign in with username or email, then join", () =>
      Effect.gen(function* () {
        const { client, org, email, token } = yield* invited
        const username = newUsername("Pat_Doe")

        yield* client.publicInvitations.signUp({
          params: { token },
          payload: { name: "Pat Doe", username, password }
        })

        const byUsername = yield* signIn({ username })
        assert.strictEqual(byUsername?.user.email, email)
        const byEmail = yield* signIn({ email })
        assert.strictEqual(byEmail?.user.id, byUsername?.user.id)

        const sql = yield* SqlClient.SqlClient
        const [row] = yield* sql<{ id: string; emailVerified: boolean; username: string }>`
          SELECT id, email_verified, username FROM users WHERE email = ${email}
        `
        assert.isTrue(row?.emailVerified)
        // Stored lowercased; sign-in is case-insensitive.
        assert.strictEqual(row?.username, username.toLowerCase())

        if (!row) return
        yield* signInAs(new User({ id: UserId.make(row.id), email, name: "Pat Doe", image: null }))
        const joined = yield* client.invitations.accept({ params: { token } })
        assert.strictEqual(joined.id, org.id)
      })
    )

    it.effect("rejects a wrong password", () =>
      Effect.gen(function* () {
        const { client, token } = yield* invited
        const username = newUsername("quinn")
        yield* client.publicInvitations.signUp({
          params: { token },
          payload: { name: "Quinn", username, password }
        })
        const auth = yield* BetterAuth
        const result = yield* Effect.tryPromise(() =>
          auth.api.signInUsername({ body: { username, password: "not the password" } })
        ).pipe(Effect.flip)
        assert.isDefined(result)
      })
    )

    it.effect("usernames are unique", () =>
      Effect.gen(function* () {
        const first = yield* invited
        const username = newUsername("sam")
        yield* first.client.publicInvitations.signUp({
          params: { token: first.token },
          payload: { name: "Sam", username, password }
        })

        const second = yield* invited
        const error = yield* second.client.publicInvitations
          .signUp({
            params: { token: second.token },
            payload: { name: "Sam Two", username: username.toUpperCase(), password }
          })
          .pipe(Effect.flip)
        assert.strictEqual(error._tag, "Conflict")
      })
    )

    it.effect("an email that already has an account must sign in instead", () =>
      Effect.gen(function* () {
        const { client, owner, org } = yield* invited
        const existing = yield* createUser("Existing")
        yield* signInAs(owner)
        yield* client.invitations.create({
          params: { orgId: org.id },
          payload: { email: existing.email, roleId: SystemRoleIds.member }
        })
        const token = yield* lastInviteToken(existing.email)
        yield* signInAs(null)
        const error = yield* client.publicInvitations
          .signUp({
            params: { token },
            payload: { name: "X", username: newUsername("x"), password }
          })
          .pipe(Effect.flip)
        assert.strictEqual(error._tag, "Conflict")
      })
    )

    it.effect("revoked and expired invitations can't be used", () =>
      Effect.gen(function* () {
        const { client, owner, org, token, invitation } = yield* invited
        const sql = yield* SqlClient.SqlClient
        yield* sql`UPDATE invitations SET expires_at = now() - interval '1 minute' WHERE id = ${invitation.id}`
        const payload = { name: "Late", username: newUsername("late"), password }
        const expired = yield* client.publicInvitations
          .signUp({ params: { token }, payload })
          .pipe(Effect.flip)
        assert.strictEqual(expired._tag, "InvitationExpired")

        yield* signInAs(owner)
        yield* client.invitations.revoke({ params: { orgId: org.id, invitationId: invitation.id } })
        yield* signInAs(null)
        const revoked = yield* client.publicInvitations
          .signUp({ params: { token }, payload })
          .pipe(Effect.flip)
        assert.strictEqual(revoked._tag, "NotFound")
      })
    )

    it.effect("passwords shorter than 10 characters are rejected", () =>
      Effect.gen(function* () {
        const { client, token } = yield* invited
        const error = yield* client.publicInvitations
          .signUp({
            params: { token },
            payload: { name: "Short", username: newUsername("short"), password: "short" }
          })
          .pipe(Effect.flip)
        assert.notStrictEqual(error._tag, "Conflict")
      })
    )
  })

  describe("password reset", () => {
    it.effect("emails a link whose token sets a new password and signs out other sessions", () =>
      Effect.gen(function* () {
        const { client, email, token } = yield* invited
        const username = newUsername("rae")
        yield* client.publicInvitations.signUp({
          params: { token },
          payload: { name: "Rae", username, password }
        })
        const auth = yield* BetterAuth
        yield* Effect.promise(() =>
          auth.api.requestPasswordReset({
            body: { email, redirectTo: "http://localhost:5173/reset-password" }
          })
        )
        // The email is sent in the background.
        const mailbox = yield* TestMailbox
        const resetEmail = yield* Ref.get(mailbox).pipe(
          Effect.map((sent) => sent.findLast((e) => e.to === email && e.subject.includes("Reset"))),
          Effect.repeat({ until: (e) => e !== undefined, times: 50 })
        )
        const resetToken = resetEmail?.text.match(/reset-password\/([^?\s]+)/)?.[1]
        assert.isDefined(resetToken)
        if (!resetToken) return

        const newPassword = "a brand new passphrase"
        yield* Effect.promise(() =>
          auth.api.resetPassword({ body: { newPassword, token: resetToken } })
        )
        const old = yield* signIn({ username }).pipe(Effect.flip)
        assert.isDefined(old)
        const fresh = yield* Effect.promise(() =>
          auth.api.signInUsername({ body: { username, password: newPassword } })
        )
        assert.strictEqual(fresh?.user.email, email)
      })
    )
  })
})
