# Model registry

## What it is
The model registry is a plain Markdown table of current Codex CLI and Antigravity CLI (`agy`) models, slugs, effort options, routing defaults, and your subscription tiers. It overrides the generic routing table in `SKILL.md`.

## Where it lives
- Active file: `~/.usta/models.md` (user-level, never committed to a project repo).
- Seed copy: `references/models.seed.md` in this skill folder.
- First-time setup: copy `references/models.seed.md` to `~/.usta/models.md`, fill in your plan notes, and refresh before delegating.

## The 7-day rule
Model slugs, capabilities, and plan access change often. Stale slugs cause exit 1 errors or route work to superseded models.

- `preflight.mjs` checks the file modification time of `~/.usta/models.md`.
- Missing file or age > 7 days produces `WARN models`.
- Refresh `~/.usta/models.md` whenever `preflight.mjs` warns, or right after updating `codex` or `agy`.

## How to refresh
1. **Check Antigravity models** (free, no quota burn):
   Run `agy models`. Record exact slugs, note whether effort is embedded in the slug (e.g. `gemini-4-neon-high`), and flag any newly observed family whose role is unclear as `unverified, test before routing`.
2. **Check Codex models**:
   Open `codex` interactively and run `/model`, or inspect the latest `@openai/codex` release notes and `codex --help`. Verify default model, flagship model, and supported effort levels (`low`..`ultra`).
3. **Check vendor release notes / blogs**:
   Review OpenAI and Google Antigravity release notes for deprecations, context-window changes, new reasoning modes, and plan gating (Plus/Pro/Business vs Google AI Free/Pro/Ultra).
4. **Update the file**:
   Edit `~/.usta/models.md`, set `Last refreshed: YYYY-MM-DD` at the top, adjust `Routing defaults` if the flagship or small model changed, and save (updating the file timestamp resets the 7-day clock).

## File format
Keep `~/.usta/models.md` compact and structured in four sections:

| Section | Contents |
|---|---|
| Header | `Last refreshed: YYYY-MM-DD`. Reminder of the 7-day rule and verification commands. |
| `## Codex CLI (ChatGPT sign-in)` | Table (`Model \| Use for \| Notes`), supported effort levels, `$imagegen` note. |
| `## Antigravity CLI (Google sign-in)` | Table (`Model \| Use for \| Notes`), slug/effort note, rule against routing to Claude models in `agy`. |
| `## Routing defaults` | Table (`Task class \| Agent / model / effort`) mapping standard Usta work classes to concrete slugs. |
| `## User plan notes` | User's ChatGPT and Google AI subscription tiers (determines access to flagship/Neon/Carbon models and quota budgets). |

## Rules
- Never fabricate slugs: copy them verbatim from `agy models` or Codex `/model`.
- Never route work to Claude models inside `agy`; Claude is already the orchestrator.
- Test any newly discovered model on a small read-only or low-risk brief before making it a routing default.
