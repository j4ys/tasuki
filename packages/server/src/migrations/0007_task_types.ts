import { Effect } from "effect"
import { SqlClient } from "effect/sql"

// Per-board task types (Epic, Task, Story, Bug, Subtask, and any the board
// adds). Each type sits at one of three fixed levels; tasks keep their level
// next to their type, so the hierarchy rules (epic → standard → subtask) stay
// simple. A type's level never changes, so the two can't drift apart.
export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient

  yield* sql`
    CREATE TABLE task_types (
      id uuid PRIMARY KEY DEFAULT uuidv7(),
      board_id uuid NOT NULL REFERENCES boards (id) ON DELETE CASCADE,
      name text NOT NULL,
      level text NOT NULL CHECK (level IN ('epic', 'standard', 'subtask')),
      icon text NOT NULL,
      color text NOT NULL,
      position int NOT NULL,
      -- Hidden types can't be chosen for new tasks; existing tasks keep them.
      hidden boolean NOT NULL DEFAULT false,
      created_at timestamptz NOT NULL DEFAULT now()
    )
  `
  yield* sql`CREATE UNIQUE INDEX task_types_board_name_key ON task_types (board_id, lower(name))`
  yield* sql`CREATE INDEX task_types_board_idx ON task_types (board_id, position)`

  yield* sql`
    INSERT INTO task_types (board_id, name, level, icon, color, position)
    SELECT b.id, t.name, t.level, t.icon, t.color, t.position
    FROM boards b
    CROSS JOIN (VALUES
      ('Epic', 'epic', 'epic', 'violet', 1),
      ('Task', 'standard', 'task', 'blue', 2),
      ('Story', 'standard', 'story', 'green', 3),
      ('Bug', 'standard', 'bug', 'red', 4),
      ('Subtask', 'subtask', 'subtask', 'gray', 5)
    ) AS t (name, level, icon, color, position)
  `

  // tasks.type ('epic' | 'task' | 'subtask') becomes tasks.level, plus a type.
  yield* sql`DROP TRIGGER tasks_check_hierarchy ON tasks`
  yield* sql`DROP FUNCTION tasks_check_hierarchy()`
  yield* sql`ALTER TABLE tasks DROP CONSTRAINT tasks_type_check`
  yield* sql`UPDATE tasks SET type = 'standard' WHERE type = 'task'`
  yield* sql`ALTER TABLE tasks RENAME COLUMN type TO level`
  yield* sql`
    ALTER TABLE tasks ADD CONSTRAINT tasks_level_check
    CHECK (level IN ('epic', 'standard', 'subtask'))
  `
  yield* sql`ALTER TABLE tasks ADD COLUMN type_id uuid REFERENCES task_types (id)`
  yield* sql`
    UPDATE tasks t SET type_id = tt.id
    FROM task_types tt
    WHERE tt.board_id = t.board_id
      AND tt.name = CASE t.level WHEN 'epic' THEN 'Epic' WHEN 'standard' THEN 'Task' ELSE 'Subtask' END
  `
  yield* sql`ALTER TABLE tasks ALTER COLUMN type_id SET NOT NULL`
  yield* sql`CREATE INDEX tasks_type_idx ON tasks (type_id)`

  // Backs up the service's rules: a task's type is on its board and at its
  // level; epics have no parent, a standard task's parent is an epic, a
  // subtask's parent is a standard task, all on the same board.
  yield* sql`
    CREATE FUNCTION tasks_check_hierarchy() RETURNS trigger LANGUAGE plpgsql AS $$
    DECLARE
      type_board uuid;
      type_level text;
      parent_board uuid;
      parent_level text;
    BEGIN
      SELECT board_id, level INTO type_board, type_level FROM task_types WHERE id = NEW.type_id;
      IF type_board IS DISTINCT FROM NEW.board_id OR type_level IS DISTINCT FROM NEW.level THEN
        RAISE EXCEPTION 'A task''s type must be on its board and at its level'
          USING ERRCODE = 'check_violation';
      END IF;
      IF NEW.parent_id IS NULL THEN
        IF NEW.level = 'subtask' THEN
          RAISE EXCEPTION 'A subtask needs a parent task' USING ERRCODE = 'check_violation';
        END IF;
        RETURN NEW;
      END IF;
      SELECT board_id, level INTO parent_board, parent_level FROM tasks WHERE id = NEW.parent_id;
      IF parent_board IS DISTINCT FROM NEW.board_id THEN
        RAISE EXCEPTION 'A parent must be on the same board' USING ERRCODE = 'check_violation';
      END IF;
      IF NOT ((NEW.level = 'standard' AND parent_level = 'epic')
           OR (NEW.level = 'subtask' AND parent_level = 'standard')) THEN
        RAISE EXCEPTION 'A % task can''t belong to a % task', NEW.level, parent_level
          USING ERRCODE = 'check_violation';
      END IF;
      RETURN NEW;
    END
    $$
  `
  yield* sql`
    CREATE TRIGGER tasks_check_hierarchy
    BEFORE INSERT OR UPDATE OF parent_id, level, type_id, board_id ON tasks
    FOR EACH ROW EXECUTE FUNCTION tasks_check_hierarchy()
  `
})
