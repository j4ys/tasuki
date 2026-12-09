import { randomUUID } from "node:crypto"
import { PgClient } from "@effect/sql-pg"
import { Context, Effect, Layer, Redacted } from "effect"
import pg from "pg"
import { MigratorLive, pgOptions } from "../../src/Database.ts"

/**
 * Server used by integration tests. Defaults to the local dev Postgres
 * (`pnpm db:up`); CI points it at a service container.
 */
const baseUrl = process.env.TEST_DATABASE_URL ?? "postgres://tasuki:tasuki@localhost:5432/tasuki"

const admin = (statement: string) =>
  Effect.tryPromise(async () => {
    const client = new pg.Client({ connectionString: baseUrl })
    await client.connect()
    try {
      await client.query(statement)
    } finally {
      await client.end()
    }
  }).pipe(Effect.orDie)

/** Connection URL of the current test database, for clients other than `SqlClient`. */
export class TestDatabaseUrl extends Context.Service<TestDatabaseUrl, string>()(
  "tasuki/test/TestDatabaseUrl"
) {}

/**
 * A fresh, fully migrated database for one test file, dropped afterwards.
 * Provides `SqlClient` (and `PgClient`) and `TestDatabaseUrl`.
 */
export const TestDatabase = Layer.unwrap(
  Effect.gen(function* () {
    const name = `tasuki_test_${randomUUID().replaceAll("-", "")}`
    yield* Effect.acquireRelease(admin(`CREATE DATABASE ${name}`), () =>
      admin(`DROP DATABASE IF EXISTS ${name} WITH (FORCE)`)
    )
    const url = new URL(baseUrl)
    url.pathname = `/${name}`
    return MigratorLive.pipe(
      Layer.provideMerge(PgClient.layer({ url: Redacted.make(url.toString()), ...pgOptions })),
      Layer.merge(Layer.succeed(TestDatabaseUrl, url.toString()))
    )
  })
).pipe(Layer.orDie)
