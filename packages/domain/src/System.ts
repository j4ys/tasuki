import { Schema } from "effect"
import { HttpApiEndpoint, HttpApiGroup } from "effect/http-api"
import { AuthProvider } from "./Auth.ts"

export const DependencyStatus = Schema.Literals(["up", "down"])
export type DependencyStatus = typeof DependencyStatus.Type

export class Health extends Schema.Class<Health>("Health")({
  status: Schema.Literals(["ok", "degraded"]),
  version: Schema.String,
  database: DependencyStatus
}) {}

/** Public, unauthenticated settings the web app needs before sign-in. */
export class PublicConfig extends Schema.Class<PublicConfig>("PublicConfig")({
  authProviders: Schema.Array(AuthProvider)
}) {}

// Top-level group: exposed on the client as `client.health()` / `client.config()`.
export class SystemApi extends HttpApiGroup.make("system", { topLevel: true })
  .add(
    HttpApiEndpoint.get("health", "/health", {
      success: Health
    })
  )
  .add(
    HttpApiEndpoint.get("config", "/config", {
      success: PublicConfig
    })
  ) {}
