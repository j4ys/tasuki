import { HttpApiEndpoint, HttpApiGroup } from "effect/http-api"
import { Authentication, User } from "./Auth.ts"

export class MeApi extends HttpApiGroup.make("me")
  .add(
    HttpApiEndpoint.get("get", "/", {
      success: User
    })
  )
  .middleware(Authentication)
  .prefix("/me") {}
