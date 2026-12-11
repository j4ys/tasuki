# Tasuki

A simple, Jira-like task management tool: organizations → boards → tasks, with fine-grained role-based permissions.

See [`docs/plans/v1-implementation-plan.md`](docs/plans/v1-implementation-plan.md) for the full plan.

## Stack

- **Backend:** [Effect](https://effect.website) v4 (`effect/http-api`, `effect/sql` + `@effect/sql-pg`), Node.js 26 (runs TypeScript directly)
- **Frontend:** React 19, Vite, TanStack Router + Query, Tailwind CSS
- **Shared contract:** `@tasuki/domain` defines the HTTP API once; the server implements it and the web app derives a typed client from it
- **Tooling:** pnpm workspaces, TypeScript 7, Biome, Vitest

## Layout

```
packages/
  domain/   # API definition, schemas, errors (shared)
  server/   # Effect HTTP server, migrations
  ui/       # shadcn/ui components and the Tasuki theme (shared)
  web/      # React SPA
```

## Getting started

Prerequisites: Node.js 26 (`nvm use`), pnpm, and a container engine: [Podman](https://podman.io) with `podman-compose` (preferred), or Docker with Compose. See [Containers](#containers).

```sh
pnpm install
cp .env.example .env
# In .env: set BETTER_AUTH_SECRET (openssl rand -base64 32) and at least one
# OAuth provider. Setup links and callback URLs are in .env.example.
pnpm db:up        # Postgres, pgAdmin, Mailpit
pnpm dev          # server on :3000, web on :5173 (proxies /api)
```

Open http://localhost:5173 and sign in with Google or GitHub. Password accounts (sign in with username or email) can only be created from an invitation link, so the very first account has to use Google or GitHub. Always use `localhost:5173` (not `:3000`) in the browser, so the OAuth callback URLs and session cookies match.

| URL | What |
|---|---|
| http://localhost:5173 | Web app |
| http://localhost:3000/api/health | Health check |
| http://localhost:3000/api/docs | API docs (Scalar) |
| http://localhost:8025 | Mailpit (captured emails) |
| http://localhost:5050 | pgAdmin (server "Tasuki (local)" is pre-registered; DB password `tasuki`) |

## Scripts

| Command | Does |
|---|---|
| `pnpm dev` | Run server and web in watch mode |
| `pnpm typecheck` | Type-check all packages |
| `pnpm test` | Run tests. Server integration tests need Postgres running (`pnpm db:up`); each test file uses its own throwaway database |
| `pnpm lint` / `pnpm format` | Biome check / fix |
| `pnpm build` | Production build of the web app |
| `pnpm db:up` / `pnpm db:down` | Start / stop the local services in `compose.yaml` |
| `pnpm db:logs` | Follow the local services' logs |

## Containers

The local services (Postgres, pgAdmin, Mailpit) are defined in `compose.yaml`. `pnpm db:*` runs them through `scripts/compose.sh`, which uses **Podman** if it's installed and falls back to **Docker** otherwise. To force one, set `CONTAINER_ENGINE`:

```sh
CONTAINER_ENGINE=docker pnpm db:up
```

Installing Podman:

| OS | Command |
|---|---|
| Arch | `sudo pacman -S podman podman-compose` |
| Fedora | `sudo dnf install podman podman-compose` |
| Debian / Ubuntu | `sudo apt install podman podman-compose` |
| macOS | `brew install podman podman-compose && podman machine init && podman machine start` |

Podman runs rootless, so no daemon or `docker` group is needed. The script calls `podman-compose` directly when it is installed. Without it, `podman compose` falls back to `docker-compose`, which needs the Podman socket (`systemctl --user enable --now podman.socket`).

Switching an existing machine from Docker to Podman: run `CONTAINER_ENGINE=docker pnpm db:down` first so the ports are free. Podman has its own volumes, so the local database starts empty; migrations recreate the schema on the next server start, and you sign in again.

If Podman fails with `Process org.freedesktop.systemd1 exited with status 1`, `Failed to add pause process to systemd sandbox cgroup`, or `podman-compose` keeps repeating `podman wait ... no such container`, your shell's `DBUS_SESSION_BUS_ADDRESS` points at a separately started dbus daemon (often from `dbus-launch` in an X/WM startup script) instead of systemd's user bus. Rootless Podman needs the systemd one to create cgroups. Fix it for the current shell, and in your shell profile to make it stick:

```sh
export DBUS_SESSION_BUS_ADDRESS="unix:path=$XDG_RUNTIME_DIR/bus"
podman pod rm -f pod_tasuki   # clean up the half-created pod, then pnpm db:up again
```

## Migrations

Migrations live in `packages/server/src/migrations/` and run automatically on server start. To add one, create `NNNN_name.ts` exporting an Effect as default and register it in `migrations/index.ts`. Never edit a migration that has already been applied.

## UI components

Components live in `packages/ui` and are added with the shadcn CLI, run from that package:

```sh
cd packages/ui
pnpm dlx shadcn@4.24.1 add <component>
```

The web app imports them as `@tasuki/ui/components/<component>` and its stylesheet imports `@tasuki/ui/globals.css`. Theme tokens (colors, type scale, radius) are in `packages/ui/src/styles/globals.css` and come from the "Linear-inspired" foundations in the Tasuki design canvas. The app is dark-only for now. Controls are 30px tall: after adding a component, check its sizes against `button.tsx` and `input.tsx`.
