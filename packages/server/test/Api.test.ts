import { assert, describe, it } from "@effect/vitest"
import { TasukiApi } from "@tasuki/domain/Api"
import { User, UserId } from "@tasuki/domain/Auth"
import type { DependencyStatus } from "@tasuki/domain/System"
import { Effect, Layer, Option } from "effect"
import { HttpServer } from "effect/http"
import { HttpApiTest } from "effect/http-api"
import { AuthenticationLive, Sessions } from "../src/Auth.ts"
import { AuthConfig } from "../src/AuthConfig.ts"
import { DatabaseHealth } from "../src/Database.ts"
import { MeHandlers } from "../src/http/Me.ts"
import { SystemHandlers } from "../src/http/System.ts"

const alice = new User({
  id: UserId.make("0193f3a2-7c1e-7000-8000-000000000001"),
  email: "alice@example.com",
  name: "Alice",
  image: null
})

const makeClient = HttpApiTest.groups(TasukiApi, ["system", "me"])

/** Full HTTP pipeline with stubbed session lookup and database health. */
const withApp = (options: {
  readonly signedIn?: User
  readonly database?: DependencyStatus
  readonly providers?: ReadonlyArray<"google" | "github">
}) =>
  Effect.provide(
    Layer.mergeAll(SystemHandlers, MeHandlers).pipe(
      Layer.provideMerge(AuthenticationLive),
      Layer.provide(Sessions.layerStub(Option.fromNullishOr(options.signedIn))),
      Layer.provide(DatabaseHealth.layerStub(options.database ?? "up")),
      Layer.provide(AuthConfig.layerTest(options.providers)),
      Layer.merge(HttpServer.layerServices)
    )
  )

describe("GET /api/health", () => {
  it.effect("reports ok when the database is up", () =>
    Effect.gen(function* () {
      const client = yield* makeClient
      const health = yield* client.health()
      assert.strictEqual(health.status, "ok")
      assert.strictEqual(health.database, "up")
    }).pipe(withApp({ database: "up" }))
  )

  it.effect("reports degraded when the database is down", () =>
    Effect.gen(function* () {
      const client = yield* makeClient
      const health = yield* client.health()
      assert.strictEqual(health.status, "degraded")
      assert.strictEqual(health.database, "down")
    }).pipe(withApp({ database: "down" }))
  )
})

describe("GET /api/config", () => {
  it.effect("lists only the sign-in providers that are configured", () =>
    Effect.gen(function* () {
      const client = yield* makeClient
      const config = yield* client.config()
      assert.deepStrictEqual(config.authProviders, ["github"])
    }).pipe(withApp({ providers: ["github"] }))
  )
})

describe("GET /api/me", () => {
  it.effect("returns the signed-in user", () =>
    Effect.gen(function* () {
      const client = yield* makeClient
      const me = yield* client.me.get()
      assert.deepStrictEqual(me, alice)
    }).pipe(withApp({ signedIn: alice }))
  )

  it.effect("fails with Unauthorized without a session", () =>
    Effect.gen(function* () {
      const client = yield* makeClient
      const error = yield* client.me.get().pipe(Effect.flip)
      assert.strictEqual(error._tag, "Unauthorized")
    }).pipe(withApp({}))
  )
})
