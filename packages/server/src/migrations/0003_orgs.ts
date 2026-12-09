import { Effect } from "effect"
import { SqlClient } from "effect/sql"

// Organizations, roles, memberships, invitations and the activity log.
//
// System roles have fixed ids (see SystemRoleIds in @tasuki/domain/Roles) and
// are seeded here with the permissions as of this migration. Owner and Admin
// are granted everything by the authorization code regardless of what is
// stored, so new permissions don't need a data migration for them.
export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient

  yield* sql`
    CREATE TABLE organizations (
      id uuid PRIMARY KEY DEFAULT uuidv7(),
      name text NOT NULL,
      slug citext NOT NULL,
      created_by uuid NOT NULL REFERENCES users (id),
      created_at timestamptz NOT NULL DEFAULT now(),
      updated_at timestamptz NOT NULL DEFAULT now(),
      deleted_at timestamptz
    )
  `
  // Slugs are unique among live orgs; a deleted org's slug can be reused.
  yield* sql`
    CREATE UNIQUE INDEX organizations_slug_key ON organizations (slug)
    WHERE deleted_at IS NULL
  `

  yield* sql`
    CREATE TABLE roles (
      id uuid PRIMARY KEY DEFAULT uuidv7(),
      org_id uuid REFERENCES organizations (id) ON DELETE CASCADE,
      scope text NOT NULL CHECK (scope IN ('org', 'board')),
      name text NOT NULL,
      description text NOT NULL DEFAULT '',
      permissions text[] NOT NULL DEFAULT '{}',
      is_system boolean NOT NULL DEFAULT false,
      position int NOT NULL DEFAULT 0,
      created_at timestamptz NOT NULL DEFAULT now(),
      updated_at timestamptz NOT NULL DEFAULT now(),
      CHECK (is_system = (org_id IS NULL)),
      UNIQUE NULLS NOT DISTINCT (org_id, scope, name)
    )
  `

  yield* sql`
    INSERT INTO roles (id, scope, name, description, permissions, is_system, position) VALUES
      ('00000000-0000-7000-8000-000000000001', 'org', 'Owner',
       'Full control, including deleting the organization. Exactly one per organization.',
       ARRAY['org:update', 'org:delete', 'org:manage_members', 'org:invite', 'org:manage_roles',
             'org:view_audit_log', 'board:create'], true, 1),
      ('00000000-0000-7000-8000-000000000002', 'org', 'Admin',
       'Manages the organization, its members, roles and boards.',
       ARRAY['org:update', 'org:manage_members', 'org:invite', 'org:manage_roles',
             'org:view_audit_log', 'board:create'], true, 2),
      ('00000000-0000-7000-8000-000000000003', 'org', 'Member',
       'Can create boards and work on the boards they are given access to.',
       ARRAY['board:create'], true, 3),
      ('00000000-0000-7000-8000-000000000011', 'board', 'Board Admin',
       'Everything on the board, including its members and statuses.',
       ARRAY['board:view', 'board:update', 'board:archive', 'board:manage_members',
             'board:manage_statuses', 'task:create', 'task:update', 'task:update_own',
             'task:delete', 'task:assign', 'comment:create', 'comment:delete_any',
             'attachment:upload', 'attachment:delete_any'], true, 1),
      ('00000000-0000-7000-8000-000000000012', 'board', 'Editor',
       'Creates, edits and assigns tasks; comments and uploads files.',
       ARRAY['board:view', 'task:create', 'task:update', 'task:update_own', 'task:assign',
             'comment:create', 'attachment:upload'], true, 2),
      ('00000000-0000-7000-8000-000000000013', 'board', 'Commenter',
       'Views the board and comments on tasks.',
       ARRAY['board:view', 'comment:create'], true, 3),
      ('00000000-0000-7000-8000-000000000014', 'board', 'Viewer',
       'Views the board.',
       ARRAY['board:view'], true, 4)
  `

  yield* sql`
    CREATE TABLE org_members (
      org_id uuid NOT NULL REFERENCES organizations (id) ON DELETE CASCADE,
      user_id uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
      role_id uuid NOT NULL REFERENCES roles (id),
      joined_at timestamptz NOT NULL DEFAULT now(),
      PRIMARY KEY (org_id, user_id)
    )
  `
  yield* sql`CREATE INDEX org_members_user_id_idx ON org_members (user_id)`
  // At most one owner per org; the service layer makes sure there is always one.
  yield* sql`
    CREATE UNIQUE INDEX org_members_one_owner ON org_members (org_id)
    WHERE role_id = '00000000-0000-7000-8000-000000000001'
  `

  yield* sql`
    CREATE TABLE invitations (
      id uuid PRIMARY KEY DEFAULT uuidv7(),
      org_id uuid NOT NULL REFERENCES organizations (id) ON DELETE CASCADE,
      email citext NOT NULL,
      role_id uuid NOT NULL REFERENCES roles (id),
      -- [{ "boardId": uuid, "roleId": uuid }], applied on accept (boards arrive in Phase 3).
      board_grants jsonb NOT NULL DEFAULT '[]',
      -- SHA-256 of the token in the invite link; the token itself is never stored.
      token_hash bytea NOT NULL UNIQUE,
      invited_by uuid NOT NULL REFERENCES users (id),
      created_at timestamptz NOT NULL DEFAULT now(),
      expires_at timestamptz NOT NULL,
      accepted_at timestamptz,
      accepted_by uuid REFERENCES users (id),
      revoked_at timestamptz
    )
  `
  // One open invitation per email per org (expired ones are revoked before re-inviting).
  yield* sql`
    CREATE UNIQUE INDEX invitations_one_open ON invitations (org_id, email)
    WHERE accepted_at IS NULL AND revoked_at IS NULL
  `

  yield* sql`
    CREATE TABLE activity_log (
      id uuid PRIMARY KEY DEFAULT uuidv7(),
      org_id uuid NOT NULL REFERENCES organizations (id) ON DELETE CASCADE,
      -- References boards once they exist (Phase 3).
      board_id uuid,
      actor_id uuid REFERENCES users (id) ON DELETE SET NULL,
      entity_type text NOT NULL,
      entity_id uuid NOT NULL,
      action text NOT NULL,
      diff jsonb NOT NULL DEFAULT '{}',
      created_at timestamptz NOT NULL DEFAULT now()
    )
  `
  yield* sql`CREATE INDEX activity_log_org_idx ON activity_log (org_id, created_at DESC)`
  yield* sql`
    CREATE INDEX activity_log_board_idx ON activity_log (board_id, created_at DESC)
    WHERE board_id IS NOT NULL
  `
})
