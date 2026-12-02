import { createServer } from "node:http"
import { NodeHttpServer, NodeRuntime } from "@effect/platform-node"
import { TasukiApi } from "@tasuki/domain/Api"
import { Config, Effect, Layer } from "effect"
import { HttpRouter } from "effect/http"
import { HttpApiBuilder, HttpApiScalar } from "effect/http-api"
import { DatabaseHealth, SqlLive } from "./Database.ts"
import { SystemHandlers } from "./http/System.ts"

const ApiRoutes = HttpApiBuilder.layer(TasukiApi, { openapiPath: "/api/openapi.json" }).pipe(
  Layer.provide(SystemHandlers),
  Layer.provide(DatabaseHealth.layer),
  Layer.provide(SqlLive)
)

const DocsRoute = HttpApiScalar.layer(TasukiApi, { path: "/api/docs" })

const ServerLive = Layer.unwrap(
  Effect.gen(function* () {
    const port = yield* Config.Port("PORT").pipe(Config.withDefault(3000))
    return NodeHttpServer.layer(createServer, { port })
  })
)

const HttpLive = HttpRouter.serve(Layer.mergeAll(ApiRoutes, DocsRoute)).pipe(
  Layer.provide(ServerLive)
)

Layer.launch(HttpLive).pipe(NodeRuntime.runMain)
