import { Effect } from "effect"
import { SqlClient } from "effect/sql"

// Statuses (kanban columns), labels and tasks.
//
// Card order within a column is a fractional index (`position`), so a move
// updates one row. Positions compare byte-wise, hence COLLATE "C".
export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient

  yield* sql`
    CREATE TABLE statuses (
      id uuid PRIMARY KEY DEFAULT uuidv7(),
      board_id uuid NOT NULL REFERENCES boards (id) ON DELETE CASCADE,
      name text NOT NULL,
      category text NOT NULL CHECK (category IN ('todo', 'in_progress', 'done')),
      color text NOT NULL,
      position int NOT NULL,
      created_at timestamptz NOT NULL DEFAULT now()
    )
  `
  yield* sql`CREATE UNIQUE INDEX statuses_board_name_key ON statuses (board_id, lower(name))`
  yield* sql`CREATE INDEX statuses_board_idx ON statuses (board_id, position)`

  // Existing boards get the default columns new boards are created with.
  yield* sql`
    INSERT INTO statuses (board_id, name, category, color, position)
    SELECT b.id, s.name, s.category, s.color, s.position
    FROM boards b
    CROSS JOIN (VALUES
      ('Backlog', 'todo', 'gray', 1),
      ('Ready', 'todo', 'blue', 2),
      ('In progress', 'in_progress', 'orange', 3),
      ('In review', 'in_progress', 'violet', 4),
      ('Done', 'done', 'green', 5)
    ) AS s (name, category, color, position)
  `

  yield* sql`
    CREATE TABLE labels (
      id uuid PRIMARY KEY DEFAULT uuidv7(),
      board_id uuid NOT NULL REFERENCES boards (id) ON DELETE CASCADE,
      name text NOT NULL,
      color text NOT NULL,
      created_at timestamptz NOT NULL DEFAULT now()
    )
  `
  yield* sql`CREATE UNIQUE INDEX labels_board_name_key ON labels (board_id, lower(name))`

  yield* sql`
    CREATE TABLE tasks (
      id uuid PRIMARY KEY DEFAULT uuidv7(),
      board_id uuid NOT NULL REFERENCES boards (id) ON DELETE CASCADE,
      number int NOT NULL,
      type text NOT NULL CHECK (type IN ('epic', 'task', 'subtask')),
      parent_id uuid REFERENCES tasks (id) ON DELETE SET NULL,
      title text NOT NULL,
      -- Rich text as a Tiptap document; null when there's no description.
      description jsonb,
      status_id uuid NOT NULL REFERENCES statuses (id),
      assignee_id uuid REFERENCES users (id) ON DELETE SET NULL,
      reporter_id uuid NOT NULL REFERENCES users (id),
      priority text NOT NULL DEFAULT 'medium'
        CHECK (priority IN ('urgent', 'high', 'medium', 'low')),
      due_date date,
      position text COLLATE "C" NOT NULL,
      created_at timestamptz NOT NULL DEFAULT now(),
      updated_at timestamptz NOT NULL DEFAULT now(),
      archived_at timestamptz,
      UNIQUE (board_id, number)
    )
  `
  yield* sql`CREATE INDEX tasks_column_idx ON tasks (board_id, status_id, position)`
  yield* sql`CREATE INDEX tasks_parent_idx ON tasks (parent_id) WHERE parent_id IS NOT NULL`
  yield* sql`CREATE INDEX tasks_assignee_idx ON tasks (assignee_id) WHERE assignee_id IS NOT NULL`

  // Backs up the service's hierarchy rules: epics have no parent, a task's
  // parent is an epic, a subtask's parent is a task, all on the same board.
  yield* sql`
    CREATE FUNCTION tasks_check_hierarchy() RETURNS trigger LANGUAGE plpgsql AS $$
    DECLARE
      parent_board uuid;
      parent_type text;
    BEGIN
      IF NEW.parent_id IS NULL THEN
        IF NEW.type = 'subtask' THEN
          RAISE EXCEPTION 'A subtask needs a parent task' USING ERRCODE = 'check_violation';
        END IF;
        RETURN NEW;
      END IF;
      SELECT board_id, type INTO parent_board, parent_type FROM tasks WHERE id = NEW.parent_id;
      IF parent_board IS DISTINCT FROM NEW.board_id THEN
        RAISE EXCEPTION 'A parent must be on the same board' USING ERRCODE = 'check_violation';
      END IF;
      IF NOT ((NEW.type = 'task' AND parent_type = 'epic')
           OR (NEW.type = 'subtask' AND parent_type = 'task')) THEN
        RAISE EXCEPTION 'A % can''t belong to a %', NEW.type, parent_type
          USING ERRCODE = 'check_violation';
      END IF;
      RETURN NEW;
    END
    $$
  `
  yield* sql`
    CREATE TRIGGER tasks_check_hierarchy
    BEFORE INSERT OR UPDATE OF parent_id, type, board_id ON tasks
    FOR EACH ROW EXECUTE FUNCTION tasks_check_hierarchy()
  `

  yield* sql`
    CREATE TABLE task_labels (
      task_id uuid NOT NULL REFERENCES tasks (id) ON DELETE CASCADE,
      label_id uuid NOT NULL REFERENCES labels (id) ON DELETE CASCADE,
      PRIMARY KEY (task_id, label_id)
    )
  `
  yield* sql`CREATE INDEX task_labels_label_idx ON task_labels (label_id)`
})
