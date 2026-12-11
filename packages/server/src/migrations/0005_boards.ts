import { Effect } from "effect"
import { SqlClient } from "effect/sql"

// Boards and board memberships.
//
// Who can see a board is decided by the Authz resolver steps: org owners and
// admins see every board, members see boards they belong to, and everyone in
// the org sees `visibility = 'org'` boards with the board's default role.
export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient

  yield* sql`
    CREATE TABLE boards (
      id uuid PRIMARY KEY DEFAULT uuidv7(),
      org_id uuid NOT NULL REFERENCES organizations (id) ON DELETE CASCADE,
      name text NOT NULL,
      -- Prefix of task keys (WEB-42). Never reused within an org, even after archiving.
      key citext NOT NULL,
      description text NOT NULL DEFAULT '',
      visibility text NOT NULL DEFAULT 'private' CHECK (visibility IN ('private', 'org')),
      -- What org members who aren't on the board get when visibility = 'org'.
      default_role_id uuid NOT NULL DEFAULT '00000000-0000-7000-8000-000000000014'
        REFERENCES roles (id),
      next_task_number int NOT NULL DEFAULT 1,
      created_by uuid NOT NULL REFERENCES users (id),
      created_at timestamptz NOT NULL DEFAULT now(),
      updated_at timestamptz NOT NULL DEFAULT now(),
      archived_at timestamptz,
      UNIQUE (org_id, key)
    )
  `

  yield* sql`
    CREATE TABLE board_members (
      board_id uuid NOT NULL REFERENCES boards (id) ON DELETE CASCADE,
      user_id uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
      role_id uuid NOT NULL REFERENCES roles (id),
      added_at timestamptz NOT NULL DEFAULT now(),
      PRIMARY KEY (board_id, user_id)
    )
  `
  yield* sql`CREATE INDEX board_members_user_id_idx ON board_members (user_id)`

  yield* sql`
    ALTER TABLE activity_log
      ADD CONSTRAINT activity_log_board_id_fkey
      FOREIGN KEY (board_id) REFERENCES boards (id) ON DELETE CASCADE
  `
})
