# Tasuki — Agile, Scrum & Kanban Design Document

_Last updated: 2026-12-12_

This document specifies how to integrate **Kanban flow controls**, **Scrum sprints & backlog planning**, **estimation**, **epic roadmaps**, and **Agile reporting** into Tasuki without complicating lightweight boards.

It builds directly on the architecture in [`v1-implementation-plan.md`](./v1-implementation-plan.md) (Effect backend, `@tasuki/domain` shared `HttpApi`, PostgreSQL migrations with `UUIDv7` and fractional indexing, `Authz` permission catalog, and React + TanStack Router/Query + `dnd-kit`).

---

## 1. Goals & Design Principles

### Goals
- **Kanban as a first-class workflow:** WIP limits per column, horizontal swimlanes, optional separate backlog, and flow metrics (lead time, cycle time, cumulative flow).
- **Scrum as a clean per-board opt-in:** Product backlog ranking, sprint planning (drag-and-drop), sprint lifecycle (plan → start → complete with unfinished-task rollover), story point estimation, and sprint reports (burndown, burnup, velocity).
- **Shared Agile visibility:** Epic progress roll-ups (count + estimate) and a timeline roadmap view that works in both Kanban and Scrum modes.

### Principles
1. **Zero tax on simple boards.** New boards default to **Kanban** with sprints and estimation turned off. Enabling Scrum or estimation is a board setting, reversible at any time without losing tasks.
2. **Reuse existing primitives.** Status categories (`todo | in_progress | done`), configurable task types & hierarchy (`epic → standard → subtask`), fractional indexing, `Authz` string permissions, and transactional writes already cover most of the foundation.
3. **One source of truth for metrics.** Status transitions and sprint membership changes are recorded in dedicated indexed event tables inside the same `sql.withTransaction` as every write—never reconstructed by scraping `activity_log` diffs.
4. **Hierarchy stays consistent.** Epics span sprints; standard tasks enter sprints; subtasks follow their parent task's sprint so a story and its subtasks never split across sprints.

### Non-goals (for this milestone)
- Multi-board / cross-org portfolio sprints (PI planning, SAFe)
- Time logging / timesheets / billing
- Automated capacity planning by individual holiday calendars
- Multiple concurrent active sprints per board (designed so the single-active-sprint constraint can be relaxed later)

---

## 2. Board Workflow Modes & Capabilities

Instead of two rigid, incompatible board types, a board has a **workflow mode** and two independent **capability toggles**:

| Setting | Values | Default | Effect |
|---|---|---|---|
| `workflow` | `kanban` \| `scrum` | `kanban` | `scrum` enables Sprints, the Backlog & Sprint Planning view, Active Sprint scoping on the board, and Sprint reports. |
| `backlogEnabled` | `boolean` | `false` (`true` in `scrum`) | In Kanban mode, adds a separate Backlog view so unprioritized `todo` items stay off the active board. Always on in Scrum. |
| `estimation` | `none` \| `points` \| `t_shirt` \| `hours` | `none` | Enables the Estimate field on tasks and estimate roll-ups on Epics, Sprints, and Reports. |

### Switching modes safely
- **Kanban → Scrum:** Existing tasks start in the Backlog (`sprint_id = NULL`). Nothing is deleted or moved.
- **Scrum → Kanban:** Blocked while a sprint is `active` (prompt user to complete or cancel the active sprint first). Planned/completed sprints and historical reports are preserved; all open tasks appear on the Kanban board.

---

## 3. Data Model (PostgreSQL)

All new IDs use PostgreSQL 18 `uuidv7()` and branded Schema types (`SprintId`) in `packages/domain/src/Ids.ts`.

### 3.1 Alterations to existing tables

#### `boards`
| Column | Type | Notes |
|---|---|---|
| `workflow` | `text NOT NULL DEFAULT 'kanban'` | `CHECK (workflow IN ('kanban', 'scrum'))` |
| `backlog_enabled` | `boolean NOT NULL DEFAULT false` | Must be `true` when `workflow = 'scrum'` |
| `estimation` | `text NOT NULL DEFAULT 'none'` | `CHECK (estimation IN ('none', 'points', 't_shirt', 'hours'))` |
| `default_sprint_days` | `int NOT NULL DEFAULT 14` | Pre-fills `ends_at` when creating a new sprint (`CHECK (default_sprint_days BETWEEN 1 AND 90)`) |

#### `statuses`
| Column | Type | Notes |
|---|---|---|
| `wip_limit` | `int` | `NULL` = unlimited; `CHECK (wip_limit IS NULL OR wip_limit > 0)` |
| `is_backlog` | `boolean NOT NULL DEFAULT false` | Marks the status(es) hidden from the active board when `backlog_enabled = true` in Kanban mode |

#### `tasks`
| Column | Type | Notes |
|---|---|---|
| `sprint_id` | `uuid REFERENCES sprints (id) ON DELETE SET NULL` | Only allowed on `level = 'standard'` tasks (same board). Epics have `NULL`; subtasks inherit their parent's sprint. |
| `backlog_position` | `text COLLATE "C" NOT NULL` | Fractional index for ordering across Backlog and Sprint lists independently of Kanban column `position`. Backfilled from `position`. |
| `estimate` | `numeric(6, 2)` | `NULL` = unestimated; `CHECK (estimate IS NULL OR estimate >= 0)`. For `t_shirt`, stored as canonical numeric weights (`XS=1, S=2, M=3, L=5, XL=8`) so roll-ups and charts share one formula. Only `level = 'standard'` tasks count toward sprint velocity and burndown totals (subtasks are excluded to prevent double-counting). |
| `start_date` | `date` | Optional target start date (primarily for Epics on the Roadmap; usable on any task). |
| `started_at` | `timestamptz` | Set the first time a task enters a status with `category = 'in_progress'` (or `'done'` directly). Preserved on reopen so cycle time reflects total active work. |
| `completed_at` | `timestamptz` | Set when entering a status with `category = 'done'`; cleared (`NULL`) if moved back to `todo` or `in_progress`. |

Indexes on `tasks`:
- `tasks_sprint_idx ON tasks (board_id, sprint_id, backlog_position) WHERE archived_at IS NULL`
- `tasks_backlog_idx ON tasks (board_id, backlog_position) WHERE sprint_id IS NULL AND archived_at IS NULL`
- `tasks_completed_idx ON tasks (board_id, completed_at) WHERE completed_at IS NOT NULL`

### 3.2 New tables

#### `sprints`
| Column | Type | Notes |
|---|---|---|
| `id` | `uuid PRIMARY KEY DEFAULT uuidv7()` | |
| `board_id` | `uuid NOT NULL REFERENCES boards (id) ON DELETE CASCADE` | |
| `name` | `text NOT NULL` | e.g. `Sprint 12` (auto-suggested from board sprint count) |
| `goal` | `text NOT NULL DEFAULT ''` | Short objective shown in the active sprint banner |
| `status` | `text NOT NULL DEFAULT 'planned'` | `CHECK (status IN ('planned', 'active', 'completed'))` |
| `starts_at` | `date` | Planned start date |
| `ends_at` | `date` | Planned end date (`CHECK (starts_at IS NULL OR ends_at IS NULL OR ends_at >= starts_at)`) |
| `started_at` | `timestamptz` | Actual timestamp when Start Sprint was clicked |
| `completed_at` | `timestamptz` | Actual timestamp when Complete Sprint was clicked |
| `position` | `int NOT NULL` | Display order of planned sprints in the Backlog view |
| `committed_points` | `numeric(8, 2)` | Snapshot of total estimated points at sprint start |
| `committed_tasks` | `int` | Snapshot of total tasks at sprint start |
| `completed_points` | `numeric(8, 2)` | Snapshot of completed points at sprint completion |
| `completed_tasks` | `int` | Snapshot of completed tasks at sprint completion |
| `created_by` | `uuid NOT NULL REFERENCES users (id)` | |
| `created_at` | `timestamptz NOT NULL DEFAULT now()` | |

Constraints & indexes:
- `UNIQUE (board_id, lower(name))`
- `CREATE UNIQUE INDEX sprints_one_active_per_board ON sprints (board_id) WHERE status = 'active'` — guarantees at most one active sprint per board (drop this index later if parallel sprints are ever introduced).
- `CREATE INDEX sprints_board_status_idx ON sprints (board_id, status, position)`

#### `sprint_events` (Burndown, Burnup & Scope-Change Ledger)
| Column | Type | Notes |
|---|---|---|
| `id` | `uuid PRIMARY KEY DEFAULT uuidv7()` | |
| `board_id` | `uuid NOT NULL REFERENCES boards (id) ON DELETE CASCADE` | |
| `sprint_id` | `uuid NOT NULL REFERENCES sprints (id) ON DELETE CASCADE` | |
| `task_id` | `uuid REFERENCES tasks (id) ON DELETE SET NULL` | Preserves history even if a task is later deleted |
| `event` | `text NOT NULL` | `CHECK (event IN ('added', 'removed', 'completed', 'reopened', 'estimate_changed'))` |
| `points_delta` | `numeric(8, 2) NOT NULL DEFAULT 0` | Signed change in **remaining** work (e.g. `+5` added, `-5` completed, `+5` reopened, `+2` estimate raised from 3→5) |
| `scope_delta` | `numeric(8, 2) NOT NULL DEFAULT 0` | Signed change in **total sprint scope** (`+5` added mid-sprint, `-5` removed mid-sprint, `0` on completion) |
| `task_delta` | `int NOT NULL DEFAULT 0` | `+1` / `-1` / `0` for task-count burndown when estimation is `none` |
| `occurred_at` | `timestamptz NOT NULL DEFAULT now()` | |

Index: `sprint_events_sprint_time_idx ON sprint_events (sprint_id, occurred_at)`

#### `task_status_events` (Cycle Time, Lead Time & CFD)
| Column | Type | Notes |
|---|---|---|
| `id` | `uuid PRIMARY KEY DEFAULT uuidv7()` | |
| `board_id` | `uuid NOT NULL REFERENCES boards (id) ON DELETE CASCADE` | |
| `task_id` | `uuid NOT NULL REFERENCES tasks (id) ON DELETE CASCADE` | |
| `from_status_id` | `uuid REFERENCES statuses (id) ON DELETE SET NULL` | `NULL` on initial creation |
| `to_status_id` | `uuid REFERENCES statuses (id) ON DELETE SET NULL` | |
| `from_category` | `text` | `'todo' \| 'in_progress' \| 'done' \| NULL` |
| `to_category` | `text NOT NULL` | `'todo' \| 'in_progress' \| 'done'` |
| `occurred_at` | `timestamptz NOT NULL DEFAULT now()` | |

Indexes:
- `task_status_events_board_time_idx ON task_status_events (board_id, occurred_at)`
- `task_status_events_task_time_idx ON task_status_events (task_id, occurred_at)`

### 3.3 Integrity Rules & Triggers
1. **Sprint board match & level rule:** A `BEFORE INSERT OR UPDATE OF sprint_id, level, board_id` trigger on `tasks` enforces:
   - `sprint_id` must belong to the same `board_id`.
   - `level = 'epic'` cannot have a `sprint_id`.
   - `level = 'subtask'` cannot set an independent `sprint_id` (subtasks always appear under their parent task's sprint).
2. **Completed sprint immutability:** Tasks cannot be added to or removed from a `completed` sprint. Moving a task out of a `completed` sprint is only allowed via explicit service action (and forbidden once completed).
3. **Deleting a planned sprint:** Permitted only while `status = 'planned'`; clears `sprint_id = NULL` on its tasks (returning them to the Backlog) in one transaction. Active or completed sprints cannot be deleted.
4. **Status transitions:** Every `Tasks.create` and `Tasks.move` writes a `task_status_events` row, updates `started_at` / `completed_at`, and—if the task is in an `active` sprint—writes a `sprint_events` row (`completed` or `reopened`) inside the same `sql.withTransaction`.
5. **Estimate changes:** Updating `tasks.estimate` on an unfinished task inside an `active` sprint writes an `estimate_changed` row to `sprint_events` with `points_delta = new - old` and `scope_delta = new - old`.

---

## 4. Permissions & Access Control

Add one new board-scope permission to `BoardPermissions` in `packages/domain/src/Permissions.ts`:

- `sprint:manage` — create, edit, reorder, start, complete, and delete planned sprints.

Existing permissions cover the rest with no surprises:
- `board:update` — switch board workflow (`kanban` ↔ `scrum`), toggle `backlogEnabled`, change `estimation` mode, configure `default_sprint_days`.
- `board:manage_statuses` — set or clear `wip_limit` and `is_backlog` on statuses.
- `task:update` / `task:update_own` — set `estimate`, set `start_date`, move tasks between Backlog and planned/active sprints, reorder `backlog_position`.
- `board:view` — view Backlog, Roadmap, and Reports.

Built-in role mapping (no DB migration required for system roles):
- **Board Admin:** automatically receives the entire `BoardPermissions` catalog (including `sprint:manage`).
- **Editor:** can edit tasks, estimates, and move tasks into/out of sprints, but cannot start/complete/delete sprints unless granted `sprint:manage` via a custom role.
- **Commenter / Viewer:** read-only access to board, backlog, roadmap, and reports.

---

## 5. API Contract (`@tasuki/domain`)

All endpoints live in `@tasuki/domain`, use `Authentication` middleware, and enforce permissions via `Authz`.

### 5.1 Extended existing groups

| Group | Additions |
|---|---|
| `boards` | `Board` includes `workflow`, `backlogEnabled`, `estimation`, `defaultSprintDays`. `CreateBoard` / `UpdateBoard` accept these fields. |
| `statuses` | `Status` includes `wipLimit: number \| null`, `isBacklog: boolean`. `CreateStatus` / `UpdateStatus` accept them. |
| `tasks` | `TaskSummary` / `TaskDetail` include `sprintId`, `backlogPosition`, `estimate`, `startDate`, `startedAt`, `completedAt`. `CreateTask` / `UpdateTask` accept `sprintId`, `estimate`, `startDate`. `TaskFilters` adds `sprint` (`SprintId \| "backlog" \| "active"`). New endpoint `POST /tasks/:taskId/backlog-move` (`{ sprintId: SprintId \| null, after?: TaskId, before?: TaskId }`) for ranking in Backlog/Sprint Planning. |

### 5.2 New `sprints` group (`packages/domain/src/Sprints.ts`)

| Endpoint | Path | Permission | Notes |
|---|---|---|---|
| `list` | `GET /boards/:boardId/sprints` | `board:view` | Optional `?status=planned\|active\|completed`. Returns sprints with live task/point aggregates (`taskCount`, `doneCount`, `totalPoints`, `donePoints`). |
| `create` | `POST /boards/:boardId/sprints` | `sprint:manage` | Creates a `planned` sprint. Auto-suggests next name if omitted. |
| `update` | `PATCH /sprints/:sprintId` | `sprint:manage` | Edit name, goal, `startsAt`, `endsAt`. |
| `start` | `POST /sprints/:sprintId/start` | `sprint:manage` | Fails with `Conflict` if another sprint is already `active`, or `ValidationError` if `startsAt`/`endsAt` invalid. Snapshots committed points/tasks and writes initial `sprint_events` baseline. |
| `complete` | `POST /sprints/:sprintId/complete` | `sprint:manage` | Payload `{ moveUnfinishedTo: SprintId \| null }` (`null` = Backlog). Atomically completes sprint, snapshots completed points/tasks, and rolls over unfinished tasks (with their subtasks staying attached). |
| `cancel` | `POST /sprints/:sprintId/cancel` | `sprint:manage` | Reverts an `active` sprint back to `planned` (if started by mistake): clears `started_at`, `committed_points`, `committed_tasks`, and deletes its `sprint_events` rows while keeping assigned tasks in the sprint. |
| `delete` | `DELETE /sprints/:sprintId` | `sprint:manage` | Only for `planned` sprints; returns tasks to Backlog. |

### 5.3 New `reports` group (`packages/domain/src/Reports.ts`)

| Endpoint | Path | Permission | Returns |
|---|---|---|---|
| `burndown` | `GET /sprints/:sprintId/burndown` | `board:view` | `{ sprint, unit: "points" \| "tasks", ideal: Point[], remaining: Point[], scope: Point[], events: ScopeChange[] }` — daily series from `startedAt` to `endsAt` (or `completedAt`). |
| `velocity` | `GET /boards/:boardId/reports/velocity` | `board:view` | Last `N` completed sprints (`?limit=10`): `{ sprintId, name, committedPoints, completedPoints, committedTasks, completedTasks }[]` + rolling average. |
| `flow` | `GET /boards/:boardId/reports/flow` | `board:view` | Query `?days=30` (or `14 \| 30 \| 90`). Returns: (a) daily **CFD** counts by status category, (b) **cycle time** & **lead time** median/p85/average in hours, and (c) throughput (tasks completed per week). |
| `roadmap` | `GET /boards/:boardId/roadmap` | `board:view` | All live Epics on the board with `startDate`, `dueDate`, `statusId`, `childCount`, `childrenDone`, `totalPoints`, `donePoints`, and earliest/latest sprint dates of their child tasks. |

---

## 6. Key Flows & Edge Cases

### 6.1 Kanban WIP Limits & Swimlanes
- **WIP limits:** Each column header displays `count` normally, or `count / limit` when `wipLimit !== null`. When `count > wipLimit`, the column header badge and subtle column border shift to a warning amber (`#FFB057` / `#3A2614`). Limits are **soft** (never block dragging a card out of or into a column), preserving team velocity during urgent incidents.
- **Swimlanes:** Pure view-layer grouping on `KanbanBoard` controlled by a `?group=` URL search param (`none | epic | parent | assignee | priority | type`).
  - Each swimlane renders a collapsible horizontal band with the existing columns inside.
  - Subtasks remain independent draggable cards by default; teams that want story-level lanes can choose `?group=parent`.
  - Dragging a card within a swimlane moves its status/position; dragging across swimlanes also updates the grouped property (e.g., dragging from Epic A's lane to Epic B's lane updates `parentId`, or from Alice's lane to Bob's lane updates `assigneeId` if the user holds `task:assign`).

### 6.2 Sprint Planning (Backlog View)
1. Page displays collapsible sections in order: **Active sprint** (if any), **Planned sprints** (ordered by `position`), and **Backlog** (`sprintId = null`, excluding epics).
2. An optional collapsible **Epics panel** on the left lets planners filter the backlog by Epic or drag a task onto an Epic to set `parentId`.
3. Dragging a task within or across sections calls `POST /tasks/:taskId/backlog-move` with optimistic cache updates (same `baseTasks` anti-bounce pattern already used in `KanbanBoard`).
4. Each sprint header displays: sprint name, date range, task count, status-category breakdown pills (`todo` / `in progress` / `done`), total estimate points, and primary action (**Start sprint** on the top planned sprint when none is active, **Complete sprint** on the active sprint).

### 6.3 Completing or Cancelling a Sprint
1. **Complete sprint:** User with `sprint:manage` clicks **Complete sprint**.
   - Modal summarizes `X` completed standard tasks (`P` points) and `Y` unfinished standard tasks (`Q` points).
   - If `Y > 0`: selector for where unfinished tasks go — **Backlog** or any **Planned sprint** (plus a quick option to create a new planned sprint inline).
   - Server executes in one `sql.withTransaction`: verifies sprint is `active`, stores `completed_points` and `completed_tasks`, updates `sprints.status = 'completed'` and `completed_at = now()`, moves unfinished tasks (`status.category !== 'done'`) to `moveUnfinishedTo` at the top of its `backlog_position`, and logs `sprint.completed`.
2. **Cancel / revert sprint:** User with `sprint:manage` chooses **Revert to planned** from the active sprint overflow menu (for sprints started by mistake).
   - Server executes in one `sql.withTransaction`: verifies sprint is `active`, resets `status = 'planned'`, clears `started_at`, `committed_points`, and `committed_tasks`, deletes the sprint's `sprint_events`, leaves tasks assigned to the planned sprint, and logs `sprint.reverted`.

### 6.4 Burndown Math (Handling Mid-Sprint Scope Changes)
- At `Start sprint`, `sprints.committed_points` and `sprints.committed_tasks` are recorded, and the initial remaining value equals `committed`.
- Every subsequent event in `sprint_events` adjusts running `remaining` (`+= points_delta`) and `scope` (`+= scope_delta`) at `occurred_at`.
- Daily chart points are aggregated in SQL using `generate_series(started_at::date, end_date, '1 day')` joined against cumulative sums of `sprint_events`.
- This cleanly separates **burnup/scope creep** (a task added mid-sprint raises the scope line) from **work completed** (moving to `done` lowers the remaining line), and automatically falls back to task count when `boards.estimation === 'none'`.

### 6.5 Cycle Time & Lead Time Calculation
- **Lead time** of a completed task = `completed_at - created_at`.
- **Cycle time** of a completed task = `completed_at - started_at` (where `started_at` is stamped the first time the task moves into `in_progress`, or `done` if it skipped `in_progress`).
- Reported as **median** and **85th percentile (p85)** via Postgres `percentile_cont(0.5)` and `percentile_cont(0.85)`—far more useful to Agile teams than raw averages skewed by one forgotten ticket.

---

## 7. Frontend Architecture & Routes

### Routes under `/_authed/$orgSlug/b/$boardKey/`

| Route | Visible when | Purpose |
|---|---|---|
| `/$orgSlug/b/$boardKey` | Always | Active board (`Board \| List` toggle + `Swimlanes` selector). In Scrum mode, scopes to the active sprint and shows the sprint header (goal, days left, progress bar, **Complete sprint**); when no sprint is active, shows an empty state with a CTA to **Plan a sprint in Backlog**. |
| `/$orgSlug/b/$boardKey/backlog` | `workflow === 'scrum'` or `backlogEnabled` | Backlog & Sprint Planning workspace with drag-and-drop, sprint CRUD, and optional Epics sidebar. |
| `/$orgSlug/b/$boardKey/roadmap` | Always (optional tab) | Epic timeline & progress bars (count + points) with horizontal month/quarter scale and date editing. |
| `/$orgSlug/b/$boardKey/reports` | Always | Tabbed analytics: **Flow & Cycle Time** (all boards) + **Sprint Burndown** & **Velocity** (Scrum boards). Lightweight SVG charts (no heavy charting runtime needed; crisp dark-theme styling using Tasuki color tokens). |
| `/$orgSlug/b/$boardKey/new` | Always | Existing full-page composer updated with optional **Sprint** selector (Scrum boards) and **Estimate** field (when `estimation !== 'none'`). |
| `/$orgSlug/b/$boardKey/settings` | With settings perms | Add **Workflow** tab (`kanban` vs `scrum`, `backlogEnabled`, `estimation`, `defaultSprintDays`), and add **WIP limit** input per row in the existing **Columns** tab. |

### Navigation inside a board
A lightweight sub-navigation bar in the board header (or collapsible board sub-links in the sidebar) switches cleanly between:
- **Board** (Kanban / Active Sprint)
- **Backlog** *(when enabled)*
- **Roadmap**
- **Reports**

---

## 8. Implementation Phases

| Phase | Scope | Deliverables | Done when |
|---|---|---|---|
| **A. Kanban Flow & Estimation** | Migration `0009_kanban_flow` (`boards.estimation`, `boards.backlog_enabled`, `statuses.wip_limit`, `statuses.is_backlog`, `tasks.estimate`, `tasks.start_date`, `tasks.started_at`, `tasks.completed_at`, `task_status_events`) | WIP limits in Columns settings + Kanban column headers; Swimlanes (`?group=epic\|assignee\|priority\|type`) on `KanbanBoard`; Estimate pill on cards, list rows, `TaskDetailView`, and `CreateTaskForm`; status transition ledger written transactionally. | Columns warn over WIP limit; swimlanes group & drag smoothly; estimates save and roll up on epics. |
| **B. Scrum Sprints & Backlog** | Migration `0010_sprints` (`boards.workflow`, `boards.default_sprint_days`, `sprints`, `sprint_events`, `tasks.sprint_id`, `tasks.backlog_position`, triggers) | `sprint:manage` permission; `Sprints` Effect service & `SprintsApi`; `POST /tasks/:taskId/backlog-move`; Backlog & Sprint Planning view (`dnd-kit`); Active Sprint board scoping + Complete Sprint rollover flow; Board Settings › Workflow tab. | Team can create/rank backlog, drag tasks into a sprint, start it, work it on the board, and complete it with rollover. |
| **C. Reports & Epic Roadmap** | `Reports` Effect service & `ReportsApi` | Sprint Burndown/Burnup chart, Velocity chart, Flow report (CFD + median/p85 Cycle & Lead time + weekly throughput), and Epic Roadmap timeline view. | Reports match live `sprint_events` & `task_status_events` with accurate scope-change handling; Roadmap visualizes epic progress & dates. |

---

## 9. Testing Strategy

- **Authz tests (`packages/server/test/Authz.test.ts`):** Add `sprint:manage` matrix cases (Board Admin allowed, Editor denied by default, custom role with `sprint:manage` allowed, archived board denied).
- **Server integration tests (`packages/server/test/Sprints.test.ts`, `Reports.test.ts`):**
  - Single active sprint enforcement (`Conflict` on starting a second active sprint).
  - Trigger enforcement: epics cannot have `sprint_id`; subtasks cannot set an independent `sprint_id`; cross-board `sprint_id` rejected.
  - Complete sprint atomicity: unfinished tasks roll over to target sprint or backlog; completed tasks stay in completed sprint; committed vs. completed snapshots match.
  - Cancel/revert sprint atomicity: reverts `active → planned`, clears committed snapshots & `sprint_events`, preserves sprint task assignments, and excludes reverted sprints from velocity.
  - Burndown & velocity math: verify mid-sprint task addition (`scope_delta`), task completion (`points_delta`), reopening, estimate changes, and exclusion of subtasks from sprint totals.
  - Cycle/lead time math: verify `started_at` persists across reopen and `completed_at` clears when reopened.
- **Web component & unit tests:**
  - `KanbanBoard`: WIP warning indicator when `count > wipLimit`, swimlane grouping, drag across swimlanes.
  - `BacklogView`: drag-and-drop between backlog and planned sprint, sprint point roll-ups, complete sprint rollover dialog.
  - `CreateTaskForm` & `TaskDetailView`: estimate picker for `points` / `t_shirt` / `hours`, sprint picker hidden in Kanban mode.

---

## 10. Confirmed Decisions

1. **Sequencing:** Complete Tasuki v1 Phases 5 (Collaboration) and 6 (Admin & Polish) first, then build Agile Phases A → B → C on top of v1.
2. **Subtasks & sprint totals:** Only `level = 'standard'` tasks count toward sprint velocity, committed/completed snapshots, and burndown totals (avoiding double-counting with subtasks). On the Active Sprint board, subtasks stay independent cards by default with a `?group=parent` swimlane option for teams that prefer story-level lanes.
3. **Reverting an active sprint:** Supported via `POST /sprints/:sprintId/cancel` (available to `sprint:manage`), which reverts an `active` sprint back to `planned`, clears its start snapshots and `sprint_events`, and keeps its tasks assigned so it can be edited and started cleanly.
