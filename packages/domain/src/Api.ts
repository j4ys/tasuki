import { HttpApi, OpenApi } from "effect/http-api"
import { MeApi } from "./Me.ts"
import { SystemApi } from "./System.ts"

/**
 * The Tasuki HTTP API contract, shared by the server (which implements it)
 * and the web app (which derives a typed client from it).
 */
export class TasukiApi extends HttpApi.make("tasuki")
  .add(SystemApi)
  .add(MeApi)
  .prefix("/api")
  .annotateMerge(OpenApi.annotations({ title: "Tasuki API" })) {}
