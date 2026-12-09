import type { AuthProvider } from "@tasuki/domain/Auth"
import { Config, Context, Effect, Layer, Option, Redacted } from "effect"

export interface OAuthCredentials {
  readonly clientId: string
  readonly clientSecret: Redacted.Redacted
}

const oauthCredentials = (prefix: string) =>
  Config.all({
    clientId: Config.String(`${prefix}_CLIENT_ID`),
    clientSecret: Config.Redacted(`${prefix}_CLIENT_SECRET`)
  }).pipe(Config.option)

/** Auth settings read from the environment. */
export class AuthConfig extends Context.Service<
  AuthConfig,
  {
    /** Public origin the browser uses, e.g. http://localhost:5173 in dev. */
    readonly baseUrl: string
    /** Signs and encrypts cookies and stored OAuth tokens. At least 32 characters. */
    readonly secret: Redacted.Redacted
    readonly databaseUrl: Redacted.Redacted
    readonly google: Option.Option<OAuthCredentials>
    readonly github: Option.Option<OAuthCredentials>
    /** Providers with credentials configured, in display order. */
    readonly providers: ReadonlyArray<AuthProvider>
  }
>()("tasuki/server/AuthConfig") {
  static readonly layer = Layer.effect(
    AuthConfig,
    Effect.gen(function* () {
      const baseUrl = yield* Config.String("BETTER_AUTH_URL").pipe(
        Config.withDefault("http://localhost:5173")
      )
      const secret = yield* Config.Redacted("BETTER_AUTH_SECRET")
      const databaseUrl = yield* Config.Redacted("DATABASE_URL")
      const google = yield* oauthCredentials("GOOGLE")
      const github = yield* oauthCredentials("GITHUB")

      const providers: Array<AuthProvider> = []
      if (Option.isSome(google)) providers.push("google")
      if (Option.isSome(github)) providers.push("github")

      return AuthConfig.of({ baseUrl, secret, databaseUrl, google, github, providers })
    })
  )

  /** Fixed settings for tests; no environment needed. */
  static readonly layerTest = (
    providers: ReadonlyArray<AuthProvider> = [],
    databaseUrl = "postgres://unused"
  ) =>
    Layer.succeed(
      AuthConfig,
      AuthConfig.of({
        baseUrl: "http://localhost:5173",
        secret: Redacted.make("test-secret-test-secret-test-secret"),
        databaseUrl: Redacted.make(databaseUrl),
        google: Option.none(),
        github: Option.none(),
        providers
      })
    )
}
