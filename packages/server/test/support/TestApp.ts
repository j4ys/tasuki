import { TasukiApi } from "@tasuki/domain/Api"
import { User, UserId } from "@tasuki/domain/Auth"
import type { OrgId } from "@tasuki/domain/Ids"
import { SystemRoleIds } from "@tasuki/domain/Roles"
import { Context, Effect, Layer, Option, Ref } from "effect"
import { HttpServer } from "effect/http"
import { HttpApiTest } from "effect/http-api"
import { SqlClient } from "effect/sql"
import { AuthenticationLive, BetterAuth, Sessions } from "../../src/Auth.ts"
import { AuthConfig } from "../../src/AuthConfig.ts"
import { DatabaseHealth } from "../../src/Database.ts"
import { BoardHandlers } from "../../src/http/Boards.ts"
import { CollaborationHandlers } from "../../src/http/Collaboration.ts"
import { MeHandlers } from "../../src/http/Me.ts"
import { OrgHandlers } from "../../src/http/Orgs.ts"
import { SystemHandlers } from "../../src/http/System.ts"
import { TaskHandlers } from "../../src/http/Tasks.ts"
import { Accounts } from "../../src/services/Accounts.ts"
import { ServicesLive } from "../../src/services/index.ts"
import { Mailer, TestMailbox } from "../../src/services/Mailer.ts"
import { ObjectStorage, TestObjectStore } from "../../src/services/ObjectStorage.ts"
import { TestDatabase, TestDatabaseUrl } from "./TestDatabase.ts"

/** Who the test client is signed in as; switch with `signInAs`. */
export class TestSession extends Context.Service<TestSession, Ref.Ref<Option.Option<User>>>()(
  "tasuki/test/TestSession"
) {
  static readonly layer = Layer.effect(TestSession, Ref.make(Option.none<User>()))
}

const SessionsFromTestSession = Layer.effect(
  Sessions,
  Effect.gen(function* () {
    const session = yield* TestSession
    return Sessions.of({ getUser: () => Ref.get(session) })
  })
)

const AuthConfigTest = Layer.unwrap(
  Effect.gen(function* () {
    const url = yield* TestDatabaseUrl
    return AuthConfig.layerTest([], url)
  })
)

/**
 * The full API (real services, real Better Auth, real Postgres, recorded
 * emails) behind an in-memory HTTP client. Session lookup is the only stubbed
 * piece: tests pick the signed-in user with `signInAs`.
 */
export const TestApp = Layer.mergeAll(
  SystemHandlers,
  MeHandlers,
  ...OrgHandlers,
  ...BoardHandlers,
  ...TaskHandlers,
  ...CollaborationHandlers
).pipe(
  Layer.provideMerge(AuthenticationLive),
  Layer.provide(SessionsFromTestSession),
  Layer.provideMerge(ServicesLive),
  Layer.provideMerge(Accounts.layer),
  Layer.provideMerge(BetterAuth.layer),
  Layer.provide(Layer.mergeAll(Mailer.layerTest, ObjectStorage.layerTest)),
  Layer.provideMerge(Layer.mergeAll(TestSession.layer, TestMailbox.layer, TestObjectStore.layer)),
  Layer.provideMerge(Layer.mergeAll(DatabaseHealth.layerStub("up"), AuthConfigTest)),
  Layer.provideMerge(TestDatabase),
  Layer.merge(HttpServer.layerServices)
)

export const makeClient = HttpApiTest.groups(TasukiApi, [
  "system",
  "me",
  "orgs",
  "members",
  "roles",
  "invitations",
  "publicInvitations",
  "boards",
  "boardMembers",
  "statuses",
  "labels",
  "taskTypes",
  "tasks",
  "comments",
  "attachments",
  "notifications"
])

export const signInAs = (user: User | null) =>
  Effect.gen(function* () {
    const session = yield* TestSession
    yield* Ref.set(session, Option.fromNullishOr(user))
  })

let counter = 0
/** A unique suffix, so tests sharing a database don't collide. */
export const unique = (prefix: string) => `${prefix}-${Date.now().toString(36)}-${++counter}`

/** Inserts a user, as Better Auth would after an OAuth sign-in. */
export const createUser = (name: string, options: { readonly emailVerified?: boolean } = {}) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient
    const email = `${unique(name.toLowerCase())}@example.com`
    const [row] = yield* sql<{ id: string }>`
      INSERT INTO users (name, email, email_verified)
      VALUES (${name}, ${email}, ${options.emailVerified ?? true})
      RETURNING id
    `.pipe(Effect.orDie)
    if (!row) return yield* Effect.die("no user row")
    return new User({ id: UserId.make(row.id), email, name, image: null })
  })

/** Extracts the invite token from the last email sent to `to`. */
export const lastInviteToken = (to: string) =>
  Effect.gen(function* () {
    const mailbox = yield* TestMailbox
    const sent = yield* Ref.get(mailbox)
    const email = sent.findLast((e) => e.to === to)
    const token = email?.text.match(/\/invite\/(\S+)/)?.[1]
    if (!token) return yield* Effect.die(`no invitation email to ${to}`)
    return token
  })

/** Signs in as a new user who owns a new org. */
export const ownerWithOrg = Effect.gen(function* () {
  const client = yield* makeClient
  const owner = yield* createUser("Owner")
  yield* signInAs(owner)
  const org = yield* client.orgs.create({ payload: { name: "Acme", slug: unique("acme") } })
  return { client, owner, org }
})

/** Invites a new user with the given role and has them accept. Leaves the new member signed in. */
export const addMember = (orgId: OrgId, roleId = SystemRoleIds.member) =>
  Effect.gen(function* () {
    const client = yield* makeClient
    const user = yield* createUser("Member")
    yield* client.invitations.create({ params: { orgId }, payload: { email: user.email, roleId } })
    const token = yield* lastInviteToken(user.email)
    yield* signInAs(user)
    yield* client.invitations.accept({ params: { token } })
    return user
  })
