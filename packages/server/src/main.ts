import { createServer } from "node:http"
import { NodeHttpServer, NodeRuntime } from "@effect/platform-node"
import { TasukiApi } from "@tasuki/domain/Api"
import { Config, Effect, Layer } from "effect"
import { HttpRouter } from "effect/http"
import { HttpApiBuilder, HttpApiScalar } from "effect/http-api"
import { AuthenticationLive, AuthRoutes, BetterAuth, Sessions } from "./Auth.ts"
import { AuthConfig } from "./AuthConfig.ts"
import { DatabaseHealth, SqlLive } from "./Database.ts"
import { BoardHandlers } from "./http/Boards.ts"
import { MeHandlers } from "./http/Me.ts"
import { OrgHandlers } from "./http/Orgs.ts"
import { SystemHandlers } from "./http/System.ts"
import { TaskHandlers } from "./http/Tasks.ts"
import { Accounts } from "./services/Accounts.ts"
import { ServicesLive } from "./services/index.ts"
import { Mailer } from "./services/Mailer.ts"

// BetterAuth is built after SqlLive so migrations (incl. the auth tables) have run.
const AuthLive = BetterAuth.layer.pipe(
  Layer.provideMerge(SqlLive),
  Layer.provideMerge(Layer.mergeAll(AuthConfig.layer, Mailer.layer))
)

const ApiRoutes = HttpApiBuilder.layer(TasukiApi, { openapiPath: "/api/openapi.json" }).pipe(
  Layer.provide([SystemHandlers, MeHandlers, ...OrgHandlers, ...BoardHandlers, ...TaskHandlers]),
  Layer.provide(AuthenticationLive),
  Layer.provide(ServicesLive),
  Layer.provide([Sessions.layer, Accounts.layer, DatabaseHealth.layer]),
  Layer.provide(AuthLive)
)

const DocsRoute = HttpApiScalar.layer(TasukiApi, { path: "/api/docs" })

const ServerLive = Layer.unwrap(
  Effect.gen(function* () {
    const port = yield* Config.Port("PORT").pipe(Config.withDefault(3000))
    return NodeHttpServer.layer(createServer, { port })
  })
)

const HttpLive = HttpRouter.serve(
  Layer.mergeAll(ApiRoutes, DocsRoute, AuthRoutes.pipe(Layer.provide(AuthLive)))
).pipe(Layer.provide(ServerLive))

Layer.launch(HttpLive).pipe(NodeRuntime.runMain)
