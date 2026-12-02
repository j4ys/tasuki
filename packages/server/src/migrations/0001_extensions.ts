import { Effect } from "effect"
import { SqlClient } from "effect/sql"

// citext: case-insensitive emails and slugs.
export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient
  yield* sql`CREATE EXTENSION IF NOT EXISTS citext`
})
