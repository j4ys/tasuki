import { Effect } from "effect"
import { SqlClient } from "effect/sql"

// Which task type may contain which, per board ("an Epic can contain Bugs").
// Pairs only ever join neighbouring levels (epic → standard → subtask), so
// levels still bound the depth. Every board starts with every neighbouring
// pair allowed, which is how the hierarchy worked before.
export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient

  yield* sql`
    CREATE TABLE task_type_children (
      parent_type_id uuid NOT NULL REFERENCES task_types (id) ON DELETE CASCADE,
      child_type_id uuid NOT NULL REFERENCES task_types (id) ON DELETE CASCADE,
      PRIMARY KEY (parent_type_id, child_type_id)
    )
  `
  yield* sql`CREATE INDEX task_type_children_child_idx ON task_type_children (child_type_id)`

  yield* sql`
    INSERT INTO task_type_children (parent_type_id, child_type_id)
    SELECT p.id, c.id
    FROM task_types p
    JOIN task_types c ON c.board_id = p.board_id
      AND ((p.level = 'epic' AND c.level = 'standard')
        OR (p.level = 'standard' AND c.level = 'subtask'))
  `
})
