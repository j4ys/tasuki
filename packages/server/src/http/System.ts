import { TasukiApi } from "@tasuki/domain/Api"
import { Health, PublicConfig } from "@tasuki/domain/System"
import { Config, Effect } from "effect"
import { HttpApiBuilder } from "effect/http-api"
import { AuthConfig } from "../AuthConfig.ts"
import { DatabaseHealth } from "../Database.ts"

export const SystemHandlers = HttpApiBuilder.group(
  TasukiApi,
  "system",
  Effect.fn(function* (handlers) {
    const db = yield* DatabaseHealth
    const auth = yield* AuthConfig
    const version = yield* Config.String("APP_VERSION").pipe(Config.withDefault("dev"))
    const publicConfig = new PublicConfig({ authProviders: auth.providers })

    return handlers.handleAll({
      health: () =>
        Effect.map(
          db.check,
          (database) =>
            new Health({ status: database === "up" ? "ok" : "degraded", version, database })
        ),
      config: () => Effect.succeed(publicConfig)
    })
  })
)
