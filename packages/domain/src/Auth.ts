import { Context, Schema } from "effect"
import { HttpApiMiddleware } from "effect/http-api"

export const UserId = Schema.String.check(Schema.isUUID()).pipe(Schema.brand("UserId"))
export type UserId = typeof UserId.Type

/** The signed-in user, as exposed to the API and the web app. */
export class User extends Schema.Class<User>("User")({
  id: UserId,
  email: Schema.String,
  name: Schema.String,
  image: Schema.NullOr(Schema.String)
}) {}

/** Provided by the `Authentication` middleware to every authenticated endpoint. */
export class CurrentUser extends Context.Service<CurrentUser, User>()(
  "tasuki/domain/CurrentUser"
) {}

export class Unauthorized extends Schema.TaggedError<Unauthorized>()(
  "Unauthorized",
  { message: Schema.String },
  { httpApiStatus: 401 }
) {}

export const AuthProvider = Schema.Literals(["google", "github"])
export type AuthProvider = typeof AuthProvider.Type

/**
 * Resolves the Better Auth session cookie into a `CurrentUser`. The browser
 * sends the cookie automatically, so clients need no implementation.
 */
export class Authentication extends HttpApiMiddleware.Service<
  Authentication,
  { provides: CurrentUser; requires: never }
>()("tasuki/domain/Authentication", {
  error: Unauthorized
}) {}
