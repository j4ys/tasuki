import { Effect } from "effect"
import { SqlClient } from "effect/sql"

// Columns for Better Auth's username plugin (password sign-in with a username
// or email). `username` is stored lowercased; `display_username` keeps the
// casing the user typed. OAuth-only users have neither.
export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient
  yield* sql`ALTER TABLE users ADD COLUMN username citext UNIQUE`
  yield* sql`ALTER TABLE users ADD COLUMN display_username text`
})
