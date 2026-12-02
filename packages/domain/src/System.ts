import { Schema } from "effect"
import { HttpApiEndpoint, HttpApiGroup } from "effect/http-api"

export const DependencyStatus = Schema.Literals(["up", "down"])
export type DependencyStatus = typeof DependencyStatus.Type

export class Health extends Schema.Class<Health>("Health")({
  status: Schema.Literals(["ok", "degraded"]),
  version: Schema.String,
  database: DependencyStatus
}) {}

// Top-level group: exposed on the client as `client.health()`.
export class SystemApi extends HttpApiGroup.make("system", { topLevel: true }).add(
  HttpApiEndpoint.get("health", "/health", {
    success: Health
  })
) {}
