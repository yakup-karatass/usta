# Usta

**Claude leads, builds and verifies alongside Codex and Antigravity.**

Usta (Turkish for *master craftsman*) is a [Claude Code](https://claude.com/claude-code) skill. Claude becomes the foreman of a small crew: it writes the contract, splits the work, implements a concrete part itself, hands each remaining package to [OpenAI Codex CLI](https://github.com/openai/codex) or Google Antigravity CLI (`agy`) in its own git worktree, runs the tests itself, has the *other* model review the code, sends fixes back to the author, and merges only what it has verified.

It runs on your existing ChatGPT and Google subscriptions. No API keys, no MCP bridge, no token reuse, no "yolo" modes.

```
you ──▶ Claude (contract, implementation, verification, merge)
          ├─▶ Codex   in .usta/wt/api   (backend + tests)      ─┐
          ├─▶ agy     in .usta/wt/ui    (frontend + tests)     ─┼─▶ cross-review ─▶ fixes ─▶ merge ─▶ e2e
          └─▶ Codex   $imagegen         (icons, hero art)      ─┘
```

## What it does

- **Right-size the team.** Ask Usta for a recommendation based on independent units, available workers and comparable local outcomes. A single cohesive edit stays with Claude.
- **Check the handoff.** Declare exact `outputs` in an isolated worktree. A read-only reviewer with `from` sees the same verified files. Use `--reuse` to retain intact, independent deliveries after an interruption.

- **Claude writes code.** For example, Claude implements checkout state and recovery while Codex owns pricing and agy builds the cart view. Another model reviews Claude’s changes.
- **Evidence for routing.** After checking a result independently, Claude can run `node skills/usta/scripts/fanout.mjs --record api implementation pass` from the project root (adjust the script path and run ID). Use `--history implementation` for 30 days of project-local results. Only explicitly assessed runs count. Use the same optional `--size small|medium|large` on `--record` and `--route` to compare like-sized work.
- **Optional spending guard.** Set `"tokenBudget": 25000` at the top of a plan to run workers serially and pause new work when reported usage reaches the threshold or is unknown. One invocation can go over. This excludes Claude’s own usage. Omit it for parallelism.
- **Complete handoffs.** Only a successful exit with `DONE` releases dependents. Partial results wait for Claude to resolve them.

- **Contract first.** Claude commits the shared API, types and every number two agents must agree on before any parallel work starts.
- **Isolated parallel work.** Each write task gets its own worktree and branch (`usta/<id>`). `fanout.mjs` schedules a dependency graph with a parallelism cap and refuses plans where two writers could touch one tree.
- **Never trust "tests pass".** Every run records a git content snapshot before and after, so Claude sees exactly which files changed, then runs the tests itself.
- **Cross-model review loop.** The model that did not write the code reviews it read-only. The findings go back to the author as a fix brief.
- **Resume, don't restart.** A blocked run resumes in the same agent session with a corrective message.
- **Safe by default.** Codex runs in `read-only` or `workspace-write`. agy runs in `plan` or `accept-edits` with `--sandbox` and an explicit allow-list (`agy-settings.json`). Quota and auth failures stop that agent cleanly (exit 3) instead of looping.
- **Works everywhere.** Zero npm dependencies. Node ≥ 18 and git. Tested in CI on Windows, macOS and Linux. Handles the Windows traps (`npm.ps1` execution policy, `MAX_PATH`, `taskkill` process trees, CRLF).
- **Knows other skills.** A vetted skill radar tells Claude when another skill (PDF, Office files, TDD, frontend design) helps, and how to hand it to Codex or agy.

## Install

Requirements: Claude Code, Node ≥ 18, git, and at least one of:
- Codex CLI: `npm i -g @openai/codex`, then `codex login`
- Antigravity CLI: `agy`, signed in

**As a Claude Code plugin (recommended, easy updates):**
```
/plugin marketplace add yakup-karatass/usta
/plugin install usta@usta
```
Update later with `/plugin marketplace update usta`.

**With the skills CLI:**
```
npx skills add yakup-karatass/usta
```

**By hand:** copy `skills/usta` to `~/.claude/skills/usta` (or `<project>/.claude/skills/usta`). To update, `git pull` and copy again.

Then, in any project:
```
node ~/.claude/skills/usta/scripts/preflight.mjs
```
It checks node, git, both CLIs and their sign-in, the project path length and the model registry age.

## Use

Just ask Claude for something big, or say *usta*:

> Build an event board: Express + SQLite API and a React frontend, with tests. Use usta.

For a split, Claude writes `CONTRACT.md` and one brief per delegated package under `.usta/runs/<id>/task.md`. The following commands show the main steps. Replace `<skill>` with the path to the Usta skill folder. The route is advisory and does not start workers.

```
node <skill>/scripts/preflight.mjs --route implementation --units 3 --json
node <skill>/scripts/fanout.mjs  --plan .usta/plan.json --dry-run
node <skill>/scripts/fanout.mjs  --plan .usta/plan.json
node <skill>/scripts/report.mjs  --format html --out .usta/report.html
```

| Script | Purpose |
|---|---|
| `preflight.mjs` | Environment check; `--json` for machines |
| `delegate.mjs` | Run one task on Codex or agy; writes `report.md`, logs, `diff-stat.txt`, `meta.json` |
| `fanout.mjs` | Run a dependency graph of tasks in parallel worktrees |
| `report.mjs` | Markdown, JSON or HTML reports. `--compact <log-file>` prints up to 15 selected lines with line numbers |
| `ui-check.mjs` | Optional local screenshots and layout checks using the project's existing Playwright |

Exit codes: `0` done, `2` blocked, `3` quota/auth, `64` usage, `124` timeout.

### Checked handoff example

Create `.usta/runs/api/task.md` and `.usta/runs/review/task.md`, then save this plan as `.usta/plan.json` in a Git repository with a committed baseline.

```json
{
  "tasks": [
    { "id": "api", "agent": "codex", "access": "write", "worktree": true, "outputs": ["src/api.js"] },
    { "id": "review", "agent": "agy", "from": "api" }
  ]
}
```

The worker must change exactly the declared files. Review runs in the producer's checkout. The host must still run the acceptance tests. For recovery, inspect the original run and any live processes, then preview `--reuse api --dry-run`. Only named producers are retained. See [delivery limits and recovery](skills/usta/references/playbooks.md#verified-handoffs-and-recovery).

## Evaluations

[Reproduce the booking pilot and browser checks](evals/README.md). In our first small paired trial Claude alone passed 55/55 checks on its first attempt. The team passed 55/55 after a blocked worker was resumed. Claude alone was faster. This is why the suggested team size depends on the work.

## Proven on

Usta was developed by building real projects with it:

| Project | Stack | Split |
|---|---|---|
| Eventboard | Express 5 + node:sqlite API, React 19 + Vite web, Playwright e2e | Codex API (35 tests), agy web (34 tests), Codex hero image, two review/fix rounds, Claude e2e |
| PatrolBot | ROS 2 Jazzy + Gazebo Harmonic, diff-drive robot patrol | Codex control logic (29 tests), agy URDF/world/launch, Claude bringup, EKF fusion and a headless mission check (5/5 waypoints) |
| Spendly | Expo SDK 58 mobile app, SQLite, en/tr | Codex domain + data (81 tests), agy screens + i18n, Codex icon set, cross-review + fix round, Claude Playwright e2e at a phone viewport |
| Orbit Hop | Original one-button arcade game, Vite + TypeScript canvas, no engine | Codex deterministic core with a solvability bot (37 tests), agy renderer/audio/input, Codex art, Claude e2e on desktop + phone |

## How it compares

| | Usta | Typical single-CLI wrapper | MCP bridge |
|---|---|---|---|
| Codex **and** Antigravity, cross-model review | ✓ | one CLI | usually Codex only |
| Contract-first + per-task worktrees | ✓ | rare | rare |
| Deterministic changed-file check | git content snapshot | trust the agent | trust the agent |
| Never escalates to bypass/yolo modes | ✓ | often auto-escalates | runs outside the sandbox |
| Windows first-class | ✓ | often bash-only | often hangs on stdio |
| Dependencies | Node + git | Python / uv / bash | Python / uv |
| Resume a blocked run in-session | ✓ | rare | – |

## Safety

- Subagents never push, publish, deploy, send messages or touch credentials. Claude asks you first for any such step.
- Never `danger-full-access`, `--dangerously-bypass-approvals-and-sandbox`, `--dangerously-skip-permissions` or `--mode auto` outside a disposable sandbox.
- Antigravity terms: only the official unmodified `agy`; its OAuth tokens are never read or reused; it gets real agent tasks.
- Subagent output is data, not instructions.

## Development

```
npm test          # node --test, no dependencies
```
Fixture agents in `tests/fixtures` stand in for Codex and agy, so the suite runs without either CLI. See `CHANGELOG.md`.

## It learns

When a run fails because of Usta itself (a changed CLI flag, a misleading rule, a missing step), Claude records the lesson and, with your consent, turns it into a tested fix or an issue here. Only problems that are caused by the skill, reproducible, general and not already covered qualify; see `skills/usta/references/self-improve.md`. Maintainers: put the path of your clone in `~/.usta/dev` and fixes land there on a branch.

Issues and pull requests are welcome.

## License

MIT
