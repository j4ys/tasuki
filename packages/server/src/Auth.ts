import { Authentication, CurrentUser, Unauthorized, User, UserId } from "@tasuki/domain/Auth"
import { betterAuth } from "better-auth"
import { Context, Duration, Effect, Layer, Option, Redacted } from "effect"
import { HttpRouter, HttpServerRequest, HttpServerResponse } from "effect/http"
import pg from "pg"
import { AuthConfig } from "./AuthConfig.ts"

const makeAuth = (config: AuthConfig["Service"], pool: pg.Pool) =>
  betterAuth({
    appName: "Tasuki",
    baseURL: config.baseUrl,
    basePath: "/api/auth",
    secret: Redacted.value(config.secret),
    database: pool,
    trustedOrigins: [config.baseUrl],
    // Sign-in is OAuth-only for v1.
    emailAndPassword: { enabled: false },
    socialProviders: {
      ...Option.match(config.google, {
        onNone: () => ({}),
        onSome: (c) => ({
          google: { clientId: c.clientId, clientSecret: Redacted.value(c.clientSecret) }
        })
      }),
      ...Option.match(config.github, {
        onNone: () => ({}),
        onSome: (c) => ({
          github: { clientId: c.clientId, clientSecret: Redacted.value(c.clientSecret) }
        })
      })
    },
    // Table and column names follow our snake_case schema (migration 0002).
    user: {
      modelName: "users",
      fields: { emailVerified: "email_verified", createdAt: "created_at", updatedAt: "updated_at" }
    },
    session: {
      modelName: "sessions",
      fields: {
        userId: "user_id",
        expiresAt: "expires_at",
        ipAddress: "ip_address",
        userAgent: "user_agent",
        createdAt: "created_at",
        updatedAt: "updated_at"
      },
      expiresIn: Duration.toSeconds(Duration.days(30)),
      updateAge: Duration.toSeconds(Duration.days(1)),
      // Avoids a database lookup on every request; revocations apply within 5 minutes.
      cookieCache: { enabled: true, maxAge: Duration.toSeconds(Duration.minutes(5)) }
    },
    account: {
      modelName: "accounts",
      fields: {
        userId: "user_id",
        providerId: "provider_id",
        accountId: "account_id",
        accessToken: "access_token",
        refreshToken: "refresh_token",
        idToken: "id_token",
        accessTokenExpiresAt: "access_token_expires_at",
        refreshTokenExpiresAt: "refresh_token_expires_at",
        createdAt: "created_at",
        updatedAt: "updated_at"
      },
      encryptOAuthTokens: true,
      // Signing in with Google and GitHub using the same verified email gives one user.
      accountLinking: { enabled: true, trustedProviders: ["google", "github"] }
    },
    verification: {
      modelName: "verifications",
      fields: { expiresAt: "expires_at", createdAt: "created_at", updatedAt: "updated_at" }
    },
    advanced: {
      // Postgres generates UUIDv7 ids (column default uuidv7()).
      database: { generateId: "uuid" }
    },
    telemetry: { enabled: false }
  })

/** The configured Better Auth instance. */
export class BetterAuth extends Context.Service<BetterAuth, ReturnType<typeof makeAuth>>()(
  "tasuki/server/Auth/BetterAuth"
) {
  static readonly layer = Layer.effect(
    BetterAuth,
    Effect.gen(function* () {
      const config = yield* AuthConfig
      // Better Auth talks to Postgres through its own small pool.
      const pool = yield* Effect.acquireRelease(
        Effect.sync(
          () =>
            new pg.Pool({
              connectionString: Redacted.value(config.databaseUrl),
              max: 5,
              application_name: "tasuki-auth"
            })
        ),
        (pool) => Effect.promise(() => pool.end())
      )
      return makeAuth(config, pool)
    })
  ).pipe(Layer.provide(AuthConfig.layer))
}

/** Looks up the user for a request's session cookie. Stubbed in tests. */
export class Sessions extends Context.Service<
  Sessions,
  {
    readonly getUser: (headers: Headers) => Effect.Effect<Option.Option<User>>
  }
>()("tasuki/server/Auth/Sessions") {
  static readonly layer = Layer.effect(
    Sessions,
    Effect.gen(function* () {
      const auth = yield* BetterAuth
      const getUser = Effect.fn("Sessions.getUser")(function* (headers: Headers) {
        const session = yield* Effect.tryPromise(() => auth.api.getSession({ headers })).pipe(
          // A failed lookup (e.g. database down) is a server error, not "signed out".
          Effect.orDie
        )
        if (!session) return Option.none()
        const { user } = session
        return Option.some(
          new User({
            id: UserId.make(user.id),
            email: user.email,
            name: user.name,
            image: user.image ?? null
          })
        )
      })
      return Sessions.of({ getUser })
    })
  )

  static readonly layerStub = (user: Option.Option<User>) =>
    Layer.succeed(Sessions, Sessions.of({ getUser: () => Effect.succeed(user) }))
}

/** Server implementation of the `Authentication` middleware. */
export const AuthenticationLive = Layer.effect(
  Authentication,
  Effect.gen(function* () {
    const sessions = yield* Sessions
    return Authentication.of((httpEffect) =>
      Effect.gen(function* () {
        const request = yield* HttpServerRequest.HttpServerRequest
        const user = yield* sessions.getUser(new Headers(request.headers))
        if (Option.isNone(user)) {
          return yield* new Unauthorized({ message: "Not signed in" })
        }
        return yield* Effect.provideService(httpEffect, CurrentUser, user.value)
      })
    )
  })
)

/** Better Auth's own endpoints (OAuth redirects, callbacks, sign-out, …). */
export const AuthRoutes = HttpRouter.use(
  Effect.fn(function* (router) {
    const auth = yield* BetterAuth
    yield* router.add("*", "/api/auth/*", (request) =>
      Effect.gen(function* () {
        const webRequest = yield* HttpServerRequest.toWeb(request)
        const response = yield* Effect.promise(() => auth.handler(webRequest))
        return HttpServerResponse.fromWeb(response)
      })
    )
  })
)
