import { Effect } from "effect"
import { SqlClient } from "effect/sql"

// Phase 5: task watchers, comments (with @mentions), attachments and in-app notifications.
export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient

  yield* sql`
    CREATE TABLE task_watchers (
      task_id uuid NOT NULL REFERENCES tasks (id) ON DELETE CASCADE,
      user_id uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
      created_at timestamptz NOT NULL DEFAULT now(),
      PRIMARY KEY (task_id, user_id)
    )
  `
  yield* sql`CREATE INDEX task_watchers_user_idx ON task_watchers (user_id)`

  yield* sql`
    CREATE TABLE comments (
      id uuid PRIMARY KEY DEFAULT uuidv7(),
      task_id uuid NOT NULL REFERENCES tasks (id) ON DELETE CASCADE,
      author_id uuid NOT NULL REFERENCES users (id),
      body jsonb NOT NULL,
      mentions uuid[] NOT NULL DEFAULT '{}',
      created_at timestamptz NOT NULL DEFAULT now(),
      edited_at timestamptz,
      deleted_at timestamptz
    )
  `
  yield* sql`CREATE INDEX comments_task_idx ON comments (task_id, created_at) WHERE deleted_at IS NULL`

  yield* sql`
    CREATE TABLE attachments (
      id uuid PRIMARY KEY DEFAULT uuidv7(),
      task_id uuid NOT NULL REFERENCES tasks (id) ON DELETE CASCADE,
      uploader_id uuid NOT NULL REFERENCES users (id),
      object_key text NOT NULL UNIQUE,
      filename text NOT NULL,
      content_type text NOT NULL,
      size_bytes bigint NOT NULL CHECK (size_bytes > 0),
      status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'ready')),
      created_at timestamptz NOT NULL DEFAULT now()
    )
  `
  yield* sql`CREATE INDEX attachments_task_idx ON attachments (task_id, created_at) WHERE status = 'ready'`
  yield* sql`CREATE INDEX attachments_pending_idx ON attachments (created_at) WHERE status = 'pending'`

  yield* sql`
    CREATE TABLE notifications (
      id uuid PRIMARY KEY DEFAULT uuidv7(),
      user_id uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
      org_id uuid NOT NULL REFERENCES organizations (id) ON DELETE CASCADE,
      kind text NOT NULL
        CHECK (kind IN ('mention', 'comment', 'assigned', 'board_added', 'invited')),
      entity_type text NOT NULL,
      entity_id uuid NOT NULL,
      actor_id uuid REFERENCES users (id) ON DELETE SET NULL,
      payload jsonb NOT NULL DEFAULT '{}',
      read_at timestamptz,
      created_at timestamptz NOT NULL DEFAULT now()
    )
  `
  yield* sql`CREATE INDEX notifications_user_idx ON notifications (user_id, read_at, created_at DESC)`
})
