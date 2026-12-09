import { NodeServices } from "@effect/platform-node"
import { PgClient, PgMigrator } from "@effect/sql-pg"
import type { DependencyStatus } from "@tasuki/domain/System"
import { Config, Context, Duration, Effect, Layer, String as Str } from "effect"
import { SqlClient, type SqlError } from "effect/sql"
import { migrations } from "./migrations/index.ts"

/**
 * Postgres connection options shared by the app and tests. Columns are
 * snake_case in SQL and camelCase in results (`created_at` → `createdAt`).
 */
export const pgOptions = {
  transformResultNames: Str.snakeToCamel,
  transformQueryNames: Str.camelToSnake
} as const

/** Postgres connection pool, configured from `DATABASE_URL`. */
export const PgLive = PgClient.layerConfig({
  url: Config.Redacted("DATABASE_URL"),
  applicationName: Config.succeed("tasuki-server"),
  transformResultNames: Config.succeed(pgOptions.transformResultNames),
  transformQueryNames: Config.succeed(pgOptions.transformQueryNames)
})

/** True if the statement failed on a unique constraint (Postgres code 23505). */
export const isUniqueViolation = (error: SqlError.SqlError): boolean =>
  error.cause._tag === "UniqueViolation"

/** Runs pending migrations on startup, before anything else uses the database. */
export const MigratorLive = PgMigrator.layer({
  loader: PgMigrator.fromRecord(migrations),
  table: "schema_migrations"
}).pipe(Layer.provide(NodeServices.layer))

/** A migrated database: anything built on `SqlLive` sees the latest schema. */
export const SqlLive = MigratorLive.pipe(Layer.provideMerge(PgLive))

/** Reports whether the database is reachable. Kept separate so tests can stub it. */
export class DatabaseHealth extends Context.Service<
  DatabaseHealth,
  {
    readonly check: Effect.Effect<DependencyStatus>
  }
>()("tasuki/server/Database/DatabaseHealth") {
  static readonly layer = Layer.effect(
    DatabaseHealth,
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient
      const check = sql`SELECT 1`.pipe(
        Effect.timeout(Duration.seconds(2)),
        Effect.as("up" as const),
        Effect.catch(() => Effect.succeed("down" as const)),
        Effect.withSpan("DatabaseHealth.check")
      )
      return DatabaseHealth.of({ check })
    })
  )

  static readonly layerStub = (status: DependencyStatus) =>
    Layer.succeed(DatabaseHealth, DatabaseHealth.of({ check: Effect.succeed(status) }))
}
