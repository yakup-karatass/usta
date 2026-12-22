# Contract: <project / feature name>

Commit this file (and any shared type files) before creating agent worktrees. Every subagent reads this file as the source of truth; do not change it without updating all affected tasks.

## 1. Purpose
<2–4 sentences describing what is being built, the core user or system flow, and key invariants.>

## 2. Layers and ownership
Keep write scopes disjoint so parallel worktrees merge cleanly.

| Layer / package | Owned paths | Task ID / owner | Notes |
|---|---|---|---|
| Shared contract & types | `CONTRACT.md`, `packages/shared/**` | Claude (read-only for agents) | Committed before fanout |
| Backend / API / core | `apps/api/**` | `01-api` | Must pass unit tests |
| Frontend / UI | `apps/web/**` | `02-web` | Uses shared types + API spec |
| Product behavior | `apps/shell/**` | Claude | Implements failure recovery and tests the retry path |
| E2E & integration | `tests/e2e/**` | Claude | Runs after merge |

## 3. Shared types
Canonical file: `<path/to/types.ts or schema.json>` (or define inline below).

- Identifiers: `<UUID v4 | ULID | integer>`
- Timestamps: `<ISO-8601 UTC string | Unix ms>`
- Enums & status values: `<exact lowercase/uppercase strings>`
- Null vs omitted fields: `<state exact convention>`

```ts
// Example shared shapes — replace with project types
export interface Item {
  id: string;
  title: string;
  status: 'open' | 'closed';
  createdAt: string; // ISO-8601 UTC
}

export interface ApiError {
  code: string;      // machine-readable code from Section 4
  message: string;   // human-readable summary
  details?: Record<string, unknown>;
}
```

## 4. Interfaces and APIs
Specify every endpoint, RPC, CLI command, event, or ROS topic shared across layers.

| Method / topic | Path / name | Request / payload | Success response | Error codes |
|---|---|---|---|---|
| `GET` | `/api/items` | `?limit=&cursor=` | `200 { items: Item[], nextCursor?: string }` | `400 INVALID_QUERY` |
| `POST` | `/api/items` | `{ title: string }` | `201 Item` | `400 VALIDATION_ERROR`, `409 DUPLICATE` |
| `DELETE` | `/api/items/:id` | — | `204` (empty body) | `404 NOT_FOUND` |

Error code rules:
- Return `ApiError` JSON for all `4xx`/`5xx` responses.
- Unknown routes return `404 { "code": "NOT_FOUND", "message": "..." }`.

## 5. Shared numbers (every value two agents must agree on)
Any number left open will be guessed differently by two agents. Pin every constant here.

| Name | Value | Unit | Used by | Notes |
|---|---|---|---|---|
| `API_PORT` | `3001` | TCP port | `01-api`, `02-web`, E2E | Dev server port |
| `WEB_PORT` | `5173` | TCP port | `02-web`, E2E | Dev UI port |
| `MAX_TITLE_LEN` | `120` | chars | `01-api`, `02-web` | Reject longer titles |
| `PAGE_SIZE_DEFAULT` | `20` | items | `01-api`, `02-web` | Max `100` |
| `SHELF_POSE` | `(1.50, 0.40, 0.80)` | meters (`map` frame) | robotics logic, config | Example coordinate pin |

## 6. Commands
Fresh worktrees contain committed files only (no `node_modules`). On Windows use `npm.cmd`, `npx.cmd`, `pnpm.cmd`.

| Action | Command | Working dir | Notes |
|---|---|---|---|
| Install deps | `npm.cmd install` | repo root | Run first in a new worktree |
| Typecheck | `npm.cmd run typecheck` | repo root | Must exit 0 |
| Unit tests | `npm.cmd test` | package dir | Agents run on their own layer |
| Build | `npm.cmd run build` | repo root | Must exit 0 |
| E2E / real env | `<command>` | repo root | Run by Claude after merge |

## 7. Out of scope
- <Features explicitly excluded from this milestone>
- <Files or systems agents must not touch (CI, deploy configs, auth secrets, lockfiles unless stated)>
- <Runtime integrations Claude handles directly (Docker, WSL, ROS/Gazebo, browsers, device emulators)>
