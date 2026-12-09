import { TasukiApi } from "@tasuki/domain/Api"
import { User, UserId } from "@tasuki/domain/Auth"
import { Context, Effect, Layer, Option, Ref } from "effect"
import { HttpServer } from "effect/http"
import { HttpApiTest } from "effect/http-api"
import { SqlClient } from "effect/sql"
import { AuthenticationLive, Sessions } from "../../src/Auth.ts"
import { AuthConfig } from "../../src/AuthConfig.ts"
import { DatabaseHealth } from "../../src/Database.ts"
import { MeHandlers } from "../../src/http/Me.ts"
import { OrgHandlers } from "../../src/http/Orgs.ts"
import { SystemHandlers } from "../../src/http/System.ts"
import { ServicesLive } from "../../src/services/index.ts"
import { Mailer, TestMailbox } from "../../src/services/Mailer.ts"
import { TestDatabase } from "./TestDatabase.ts"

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

/**
 * The full API (real services, real Postgres, recorded emails) behind an
 * in-memory HTTP client. Session lookup is the only stubbed piece.
 */
export const TestApp = Layer.mergeAll(SystemHandlers, MeHandlers, ...OrgHandlers).pipe(
  Layer.provideMerge(AuthenticationLive),
  Layer.provide(SessionsFromTestSession),
  Layer.provide(ServicesLive),
  Layer.provide(Mailer.layerTest),
  Layer.provideMerge(Layer.mergeAll(TestSession.layer, TestMailbox.layer)),
  Layer.provide([DatabaseHealth.layerStub("up"), AuthConfig.layerTest()]),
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
  "invitationPreview"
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
