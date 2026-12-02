import { assert, describe, it } from "@effect/vitest"
import { TasukiApi } from "@tasuki/domain/Api"
import { Effect, Layer } from "effect"
import { HttpServer } from "effect/http"
import { HttpApiTest } from "effect/http-api"
import { DatabaseHealth } from "../src/Database.ts"
import { SystemHandlers } from "../src/http/System.ts"

const makeClient = HttpApiTest.groups(TasukiApi, ["system"])

const withDatabase = (status: "up" | "down") =>
  Effect.provide(
    Layer.mergeAll(
      SystemHandlers.pipe(Layer.provide(DatabaseHealth.layerStub(status))),
      HttpServer.layerServices
    )
  )

describe("GET /api/health", () => {
  it.effect("reports ok when the database is up", () =>
    Effect.gen(function* () {
      const client = yield* makeClient
      const health = yield* client.health()
      assert.strictEqual(health.status, "ok")
      assert.strictEqual(health.database, "up")
    }).pipe(withDatabase("up"))
  )

  it.effect("reports degraded when the database is down", () =>
    Effect.gen(function* () {
      const client = yield* makeClient
      const health = yield* client.health()
      assert.strictEqual(health.status, "degraded")
      assert.strictEqual(health.database, "down")
    }).pipe(withDatabase("down"))
  )
})
