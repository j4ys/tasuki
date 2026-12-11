# Tasuki v1 — Implementation Plan

_Last updated: 2026-12-02_

Tasuki is a simple, Jira-like task management tool. Users belong to **organizations**, organizations contain **boards**, and boards contain **tasks**. Access is controlled with role-based permissions at both the organization and board level.

## 1. Scope

### In v1

- Organizations, with members invited by email
- Boards inside an organization, with per-board membership
- Fine-grained permissions: built-in roles plus **custom roles** (org-scoped and board-scoped)
- Sign-in with **Google / GitHub OAuth** or a **username/email + password** via self-hosted **Better Auth**. Password accounts are only created from an invitation link
- Kanban boards with **custom statuses per board**
- Tasks with title, description, status, assignee, priority, due date, labels
- **Epics → tasks → subtasks** hierarchy
- **Comments with @mentions**
- **Attachments** (S3-compatible object storage)
- **In-app notifications** (polling)
- **Audit log** with an admin UI

### Out of v1 (design must not block these)

- **Per-user permission overrides.** The `Authz` resolver steps are designed so this can be added later (see §5.4).
- Real-time board updates (SSE/WebSocket)
- Board-only guests (external users who see only specific boards)
- Email/password and magic-link sign-in. Better Auth supports both, so they can be enabled later.
- Sprints, time tracking, reporting

## 2. Tech stack

| Concern | Choice |
|---|---|
| Language | TypeScript everywhere |
| Package manager / runtime | pnpm workspaces, Node.js LTS |
| Backend | Effect (`effect`, `@effect/platform`, `@effect/platform-node`) |
| API | `HttpApi` defined in a shared package. The server implements it and the client is derived via `HttpApiClient` |
| Database | PostgreSQL, accessed with `@effect/sql` + `@effect/sql-pg`, migrations via `@effect/sql` Migrator |
| Auth | Better Auth (self-hosted, open source), Google + GitHub social providers |
| Object storage | S3 API: a local S3-compatible server in dev (chosen in Phase 5; MinIO's images were withdrawn in 2026), **Cloudflare R2** in production |
| Email | `Mailer` service (Resend or SMTP in prod, console logger in dev) |
| Frontend | React + Vite, TanStack Router, TanStack Query, shadcn/ui + Tailwind, dnd-kit, Tiptap (rich text and mentions) |
| Testing | `@effect/vitest`, testcontainers (Postgres), Vitest + Testing Library (web), Playwright (E2E) |

## 3. Repository layout

```
tasuki/
  packages/
    domain/          # Shared: Schemas, branded IDs, typed errors, permission catalog, HttpApi definition
    server/          # Effect backend: layers, repos, services, HttpApi handlers, migrations, Better Auth
    ui/              # shadcn/ui components and theme tokens, imported by web
    web/             # React SPA
  docs/plans/        # Planning documents
  compose.yaml       # Dev: Postgres + pgAdmin + Mailpit (+ local S3 from Phase 5); Podman first, Docker works too
  docker-compose.prod.yml
```

`domain` holds the API contract. The server and the client both import it, so request and response types are never written twice.

## 4. Data model (PostgreSQL)

All IDs are UUIDv7 (time-ordered) and are exposed as branded Schema types (`UserId`, `OrgId`, `BoardId`, …).

### Identity (owned by Better Auth)

| Table | Notes |
|---|---|
| `users` | id, email (citext, unique), email_verified, name, image, username (citext, unique, password accounts only), display_username |
| `accounts` | OAuth provider links (Google/GitHub; tokens encrypted at rest) and password credentials (`provider_id = 'credential'`, scrypt hash) |
| `sessions` | session tokens (httpOnly cookie), 30-day expiry |
| `verifications` | Better Auth internal |

Tables are created by our own migration (`0002_auth`) and mapped to snake_case columns in the Better Auth config. Every business table references `users.id`. Better Auth's **organization plugin is not used**. Orgs, roles and authorization are owned by Tasuki.

### Business tables

| Table | Key columns |
|---|---|
| `organizations` | id, name, slug (unique), created_by, created_at, deleted_at |
| `roles` | id, org_id (NULL = system role), scope (`org` \| `board`), name, description, permissions `text[]`, is_system |
| `org_members` | org_id, user_id, role_id, joined_at. PK (org_id, user_id) |
| `invitations` | id, org_id, email, org_role_id, board_grants `jsonb` ([{board_id, role_id}]), token_hash, invited_by, expires_at, accepted_at, revoked_at |
| `boards` | id, org_id, name, key (e.g. `WEB`, unique per org), description, visibility (`private` \| `org`), default_role_id, next_task_number, archived_at |
| `board_members` | board_id, user_id, role_id. PK (board_id, user_id) |
| `statuses` | id, board_id, name, category (`todo` \| `in_progress` \| `done`), color, position |
| `task_types` | id, board_id, name, level (`epic` \| `standard` \| `subtask`), icon, color, position, hidden |
| `task_type_children` | parent_type_id, child_type_id: which type may contain which (neighbouring levels only) |
| `tasks` | id, board_id, number, type_id, level (copied from the type), parent_id, title, description `jsonb`, status_id, assignee_id, reporter_id, priority, due_date, position (fractional index), created_at, updated_at, archived_at |
| `labels` / `task_labels` | per-board labels |
| `task_watchers` | task_id, user_id (used for notifications) |
| `comments` | id, task_id, author_id, body `jsonb` (Tiptap), mentions `uuid[]`, created_at, edited_at, deleted_at |
| `attachments` | id, task_id, uploader_id, object_key, filename, content_type, size_bytes, status (`pending` \| `ready`), created_at |
| `notifications` | id, user_id, org_id, kind, entity_type, entity_id, actor_id, payload `jsonb`, read_at, created_at |
| `activity_log` | id, org_id, board_id, actor_id, entity_type, entity_id, action, diff `jsonb`, created_at |

### Rules

- Task keys (`WEB-42`) come from `boards.next_task_number`, incremented inside the task-insert transaction with `UPDATE … RETURNING`.
- Hierarchy depth: an epic contains standard tasks, and a standard task contains subtasks. All items stay within one board. The service layer enforces this and a trigger backs it up.
- Task types are per board and configurable (board settings › Types, needs `board:manage_types`). Each type sits at one of the three levels, which never changes. New boards start with Epic, Task, Story, Bug and Subtask. The first visible type of a level is the default for new tasks; hidden types can't be picked but tasks keep them; each level keeps a visible type; deleting a type in use moves its tasks to another type of the same level.
- Which type may contain which is configurable too (board settings › Hierarchy, a diagram: drag to allow, click an arrow to remove). Arrows only join neighbouring levels. Boards start with every neighbouring pair allowed, and a new type is connected to all types at the levels next to it. The service enforces the arrows whenever a parent or type changes; removing one leaves existing tasks where they are.
- Each board must keep at least one status per category. Deleting a status requires choosing a status to move its tasks to.
- Card ordering uses fractional indexing (`position text COLLATE "C"`, since keys compare byte-wise), so a move updates one row. The client says where a card goes (column, and the card it goes after or before) and the server computes the key.
- New boards start with the columns Backlog, Ready (to do), In progress, In review (in progress) and Done.
- Status and label colors come from a fixed palette (`Colors` in `domain/Statuses.ts`) that the web app maps to the design's color pairs.
- Labels: anyone who can edit tasks can create them while tagging. Renaming, recoloring and deleting them needs `board:update`.
- Deleting a task deletes its subtasks. Deleting an epic keeps its tasks and clears their parent.
- Indexes:
  - `activity_log (org_id, created_at desc)` and `(board_id, created_at desc)`
  - `notifications (user_id, read_at, created_at desc)`
  - `tasks (board_id, status_id, position)`

## 5. Permissions and access control

### 5.1 Permission catalog (in `domain`, a literal union)

**Org scope**
`org:update`, `org:delete`, `org:manage_members`, `org:invite`, `org:manage_roles`, `org:view_audit_log`, `board:create`

**Board scope**
`board:view`, `board:update`, `board:archive`, `board:manage_members`, `board:manage_statuses`, `task:create`, `task:update`, `task:update_own`, `task:delete`, `task:assign`, `comment:create`, `comment:delete_any`, `attachment:upload`, `attachment:delete_any`

Permissions are stored as strings, so adding one is a code change only, with no schema migration.

### 5.2 Built-in roles

| Scope | Role | Summary |
|---|---|---|
| org | Owner | Everything. Exactly one per org (transferable) |
| org | Admin | Everything except `org:delete` and ownership transfer |
| org | Member | `board:create` |
| board | Board Admin | All board-scope permissions |
| board | Editor | view, task create/update/assign, comment, upload |
| board | Commenter | view, comment |
| board | Viewer | view |

Org admins can create **custom roles** for either scope by choosing permissions from the catalog. System roles cannot be edited.

### 5.3 Resolution

The `Authz` service computes the effective permissions for (user, org, board?) by running an ordered list of **resolver steps**:

```ts
type Resolver = (ctx: AuthzContext) => Effect.Effect<Decision | null, never, Deps>
// v1 order:
// 1. OrgAdmin         – org Owner/Admin → allow all
// 2. BoardMembership  – board_members row → role permissions
// 3. BoardDefaultRole – board.visibility = 'org' and user is an org member → board.default_role
// otherwise → deny
```

- API: `Authz.require("task:delete", { boardId })` fails with `Forbidden`.
- A private board the user can't see returns **404**, not 403, so its existence isn't revealed.
- `task:update_own` allows editing tasks where the user is the reporter or the assignee.
- List queries filter by visibility in SQL. Data the user can't see is never fetched.
- Results are cached per request (`Effect.cached` / request-scoped `Ref`).
- The steps are pure functions over facts loaded in one query (`resolveBoardAccess` in `services/Authz.ts`), so the table-driven tests need no database.
- Board Admin always gets the whole board catalog, like Owner and Admin at org level, so new board permissions need no data migration.
- An archived board keeps only `board:view` and `board:archive` (to restore it) for everyone.
- Custom roles: board roles must include `board:view`, and org roles can't include `org:delete`, which stays with the owner.

### 5.4 Extension point: per-user overrides (post-v1)

Add the table `permission_overrides (board_id, user_id, permission, effect: 'allow' | 'deny')`, plus an `UserOverride` resolver inserted before `BoardMembership`. A deny always wins. Nothing that calls `Authz` changes.

### 5.5 Frontend

- Org and board responses (`MyOrg`, `Board`) include the current user's effective permissions, so no separate `me` endpoints are needed.
- `<Can perm="task:delete">` and `useCan()` hide or disable controls.
- The UI only reflects permissions. The server enforces every check.

## 6. Backend architecture (Effect)

### Layers

```
Config ─┬─ PgLive (SqlClient) ── Migrator
        ├─ BetterAuth (wraps the betterAuth() instance)
        ├─ Mailer (SMTP via nodemailer, e.g. Mailpit / Resend | Console)
        └─ ObjectStorage (S3 client → local S3 / R2)

Repos:    OrgRepo, MemberRepo, RoleRepo, InvitationRepo, BoardRepo, StatusRepo,
          TaskRepo, CommentRepo, AttachmentRepo, NotificationRepo, ActivityRepo
Services: Authz, OrgService, InviteService, RoleService, BoardService, TaskService,
          CommentService, AttachmentService, NotificationService, AuditService
Http:     HttpApiBuilder groups → handlers call services
```

### Cross-cutting

- **Authentication middleware** (`HttpApiMiddleware.Tag`). It reads the Better Auth session from the request cookies via `auth.api.getSession({ headers })` and provides `CurrentUser`. A missing or invalid session gives `Unauthorized` (401).
- **Better Auth routes.** `/api/auth/*` is mounted as a raw handler next to the HttpApi (`auth.handler(request)`).
- **Typed errors.** `Schema.TaggedError` with HTTP status annotations: `Unauthorized`, `Forbidden`, `NotFound`, `Conflict`, `ValidationError`, `InvitationExpired`, `InvitationEmailMismatch`.
- **Transactions.** Every write runs in `sql.withTransaction`, and its `activity_log` row and any `notifications` rows are written in the same transaction.
- **Config.** Loaded via `Config` / `Config.redacted` for secrets. Server startup fails if anything is missing.
- **Observability.** `Effect.withSpan` on services, structured logging, and OpenTelemetry later if needed.
- **Security.**
  - CSRF: SameSite=Lax cookies plus an Origin header check on mutations
  - Rate limiting on invite creation and on auth endpoints (Better Auth has built-in rate limiting)
  - Input size limits

### API surface (groups)

| Group | Endpoints (abridged) |
|---|---|
| `me` | get profile, list my orgs, notifications (list, mark read, unread count) |
| `orgs` | create, get, update, delete, transfer ownership |
| `members` | list, change role, remove |
| `roles` | list, create custom, update, delete (only if unused, or with a role to move members to) |
| `invitations` | create, list pending, resend, revoke, preview by token, accept |
| `boards` | list (visible), create, get, update, archive/restore, members CRUD, `me` permissions |
| `statuses` | list, create, update, reorder, delete (with a status to move its tasks to) |
| `tasks` | list (filters: status, assignee, label, type, text), get by id or by board and number, create, update, move, delete (a task's detail includes its children) |
| `labels` | CRUD |
| `comments` | list, create, edit, delete |
| `attachments` | request upload URL, confirm upload, list, get download URL, delete |
| `audit` | list org activity (filters: actor, board, action, date range; cursor pagination) |

## 7. Key flows

### 7.1 Sign-in

1. The web app calls the Better Auth client: `signIn.social({ provider: "google" | "github" })`.
2. The OAuth callback creates or updates the `users` and `accounts` rows and sets the session cookie.
3. On first sign-in with no orgs, the user goes to "Create organization" or to a pending invite.

Password sign-in accepts a username or an email. Forgotten passwords are reset through an emailed link (1-hour expiry); resetting signs out every session.

### 7.2 Invitations

1. An admin with `org:invite` submits an email, an org role, and optionally boards with a board role for each.
2. The server generates a random token and stores only its SHA-256 hash. The invite expires in 7 days, and the server emails the link `/invite/:token`.
3. The invitee opens the link and sees the org name and inviter, then signs in (OAuth or password) if needed. Without an account they can create a password account right there (`POST /invitations/:token/sign-up`): it uses the invited email, which counts as verified because the token only reaches that inbox. Open password sign-up (`/api/auth/sign-up/email`) is blocked.
4. Accepting requires the session user's **verified email to match** the invitation email. Otherwise it fails with `InvitationEmailMismatch`.
5. In one transaction: create `org_members` and `board_members` rows, mark the invite accepted, and log the activity.
6. Admins can resend (which rotates the token) or revoke pending invites.

### 7.3 Attachments

1. The client calls `POST /tasks/:id/attachments` with filename, type and size. The server checks `attachment:upload` and the size limit, inserts a `pending` row, and returns a presigned PUT URL (5-minute expiry).
2. The browser uploads directly to R2 (or the local S3 server in dev).
3. The client confirms the upload. The server HEADs the object, marks the row `ready`, and logs the activity.
4. Downloads: the server checks `board:view` and returns a short-lived presigned GET URL with `Content-Disposition`.
5. A cleanup job deletes `pending` rows and their objects after 24 hours.

The bucket is private. File bytes never pass through the app server.

### 7.4 Comments, mentions and notifications

- The comment body is Tiptap JSON. The server extracts the mention node IDs and keeps only users who can view the board.
- In the same transaction it creates notifications for:
  - users mentioned in the comment
  - the task assignee and watchers (excluding the actor)
  - a user being assigned a task
  - a user being invited or added to a board
- Commenting or being assigned automatically adds you as a watcher.
- The frontend polls the unread count every 30–60 seconds with TanStack Query.

### 7.5 Audit log

- Every mutating service call writes an `activity_log` row: actor, entity, action, and a JSON diff of the fields that changed.
- This includes permission-sensitive events: role created/edited, member role changed, member removed, board visibility changed, invite sent/accepted/revoked.
- The org settings page has an audit view (needs `org:view_audit_log`) with filters and cursor pagination.
- The task detail page has a "History" tab built from the same table.

### 7.6 Member removal and lifecycle

- Removing an org member deletes their board memberships and unassigns their open tasks. Their comments and history are kept.
- The org owner cannot leave or be removed until ownership is transferred.
- Boards are archived (soft delete), not hard-deleted, in v1.

## 8. Frontend

### Routes (TanStack Router)

```
/login
/invite/:token
/onboarding                          # create first org
/:orgSlug                            # board list
/:orgSlug/b/:boardKey                # kanban
/:orgSlug/b/:boardKey/settings       # general, members, statuses, labels
/:orgSlug/t/:taskKey                 # task detail (also as modal over board)
/:orgSlug/settings/general
/:orgSlug/settings/members
/:orgSlug/settings/invitations
/:orgSlug/settings/roles             # custom role editor (permission checklist)
/:orgSlug/settings/audit
/notifications
```

### Notes

- **API client:** `HttpApiClient.make(Api)` wrapped in TanStack Query hooks, so all API calls are typed.
- **Kanban:** dnd-kit with optimistic updates. A fractional-index key is computed on the client and checked on the server.
- **Task detail:** rich-text description, a tree of child tasks, comments, attachments, and a history tab.
- **Layout:** org switcher in the sidebar and a notification bell in the header.

## 9. Infrastructure and hosting

### Local development

`compose.yaml` (run with Podman, or Docker as a fallback) runs:

- Postgres
- Local S3-compatible server (from Phase 5)
- Mailpit (catches outgoing email)

### Production (cost-optimized)

| Component | Choice | Approx. cost |
|---|---|---|
| App server | DigitalOcean Droplet (2–4 GB), Docker Compose: API + static web + Caddy (HTTPS) | ~$12–24/mo |
| Database | Postgres in Compose on the same Droplet initially, or DO Managed Postgres later | $0 / from ~$15/mo |
| Backups | DO weekly backups + nightly `pg_dump` uploaded to R2 | ~20% of Droplet price |
| Attachments | Cloudflare R2: **no egress fees**, ~$0.015/GB-month, first 10 GB free | ~$0 at small scale |
| Email | Resend (free tier) or any SMTP | ~$0 |

Prices were checked 2026-12-02. Verify them before provisioning.

R2 and the local server share the S3 API, so only the endpoint and credentials differ between environments. Backblaze B2 is the fallback if storage volume grows very large.

### CI

GitHub Actions:

- typecheck, lint, unit and integration tests (a Postgres service container; each test file creates and drops its own database)
- build Docker images
- deploy to the Droplet over SSH, running migrations on startup

## 10. Phases

| # | Phase | Deliverables | Done when |
|---|---|---|---|
| 0 | Scaffold | pnpm monorepo, tsconfig refs, lint/format, docker-compose (PG, Mailpit), Migrator, shared `HttpApi` with a health endpoint, typed client used by the web app, CI | `pnpm dev` runs everything; web shows the API health check |
| 1 | Auth | Better Auth with Google + GitHub, `/api/auth/*` mount, `Authentication` middleware with `CurrentUser`, login page, protected routes | A user can sign in or out and `GET /me` works |
| 2 | Orgs and invitations | Org CRUD, members list, system roles seeded, invitations (create/resend/revoke/accept), Mailer, activity log write path | Invite → accept → member appears; actions logged |
| 3 | Boards and permissions | Permission catalog, `Authz` with resolver steps, custom roles UI, boards CRUD, board members, visibility, `<Can>` | Table-driven Authz tests pass; private boards hidden |
| 4 | Tasks | Custom statuses, kanban drag and drop, task CRUD, keys, epics/subtasks, labels, filters | Full board workflow usable |
| 5 | Collaboration | Comments + mentions, watchers, notifications + bell, attachments (R2 / local S3), choose and add the local S3 server | Mention → notification; upload and download work |
| 6 | Admin and polish | Audit log UI, task history, archive/restore, ownership transfer, member removal flow, empty states, E2E tests, production deploy | Deployed to the Droplet; E2E suite green |

## 11. Testing strategy

- **Authz:** a table-driven matrix of (role × permission × board visibility × membership) giving the expected decision. This is the most important test suite.
- **Services:** run against a real Postgres (a throwaway database per test file, on the dev or CI Postgres server) with layers swapped in tests (e.g. a `Mailer` that records sent emails, in-memory `ObjectStorage`).
- **API:** run against `HttpApiBuilder` with test layers, checking error status codes (401/403/404/409).
- **Web:** component tests for `<Can>`, the role editor and kanban reordering. Playwright covers invite → accept → create task → comment → notification.

## 12. Open questions

- Exact max attachment size and per-org storage quota (suggested: 25 MB per file, 5 GB per org)
- Whether org slugs and board keys can be renamed after creation (renaming would break saved links)
- Data retention for the audit log (suggested: keep indefinitely in v1)
- Email provider choice for production (Resend vs SMTP)
