# CLI cheatsheet (verified 2026-12-21; re-check with `--help` after updates)

All Usta wrappers are Node scripts (`delegate.mjs`, `fanout.mjs`, `preflight.mjs`; Node >= 18). No PowerShell wrappers remain.

## Codex CLI (v0.177, `@openai/codex`)
| Flag / subcommand | Purpose |
|---|---|
| `codex exec "<prompt>"` | Headless run. Default sandbox is `read-only`. |
| `codex exec resume <id> "<prompt>"` | Continue a stopped run (`delegate.mjs --resume <id>`). Session ID is in stderr (`session id: <uuid>`) and `meta.json`. |
| `--sandbox read-only\|workspace-write` | Sandbox for `exec`. Never use `danger-full-access` or `--dangerously-bypass-approvals-and-sandbox`. `--full-auto` is removed. |
| `-c sandbox_mode=<mode>` | Sandbox for `exec resume` (`read-only` or `workspace-write`). |
| `-c approval_policy=never` | Always pass explicitly; user config `on-request` makes headless `exec` reject commands. |
| `-m <slug>` | Model override (check `/model` in TUI or `~/.usta/models.md`). |
| `-c model_reasoning_effort=<level>` | `low\|medium\|high\|xhigh\|max\|ultra` (`ultra` fans out to subagents; unavailable on Luna). Marked deprecated in 0.177 help, still works. |
| `-o <path>` | Write final assistant message to file (`report.md`). |
| `--skip-git-repo-check` | Allow running outside a standard git repo check. |

- Sign in once with `codex login`; verify with `codex login status`.
- Images: built-in `$imagegen` skill (subscription quota, no API key).
- Project instructions: `AGENTS.md`. Shared skills: `<project>/.agents/skills/<name>/SKILL.md`, user skills `~/.codex/skills/`.

## Antigravity CLI (`agy` v1.6)
Binary lookup: `PATH`, `%LOCALAPPDATA%\agy\bin\agy.exe` (Windows), or `~/.local/bin/agy` (macOS/Linux).

| Flag / command | Purpose |
|---|---|
| `agy -p "<prompt>"` | Headless run. stdout = answer, stderr = diagnostics. |
| `--mode plan\|accept-edits` | Always pin mode (`plan` = read-only, runs only granted shell commands; `accept-edits` = writes). Headless may default to `auto`. Never use `--mode auto` or `--dangerously-skip-permissions`. |
| `--sandbox` | Restricts writes outside workspace (`EPERM`). Without it, granted commands run unsandboxed on the host. `delegate.mjs` enables it in write mode (`--no-sandbox` disables). |
| `--settings <file.json>` | Session-only permission file (never persisted). `delegate.mjs` writes `agy-settings.json` into the run dir. |
| `--conversation <id>` | Resume a stopped session (`delegate.mjs --resume <id>`). ID comes from `"conversation_id"` in JSON stdout (`meta.json`). |
| `--output-format json` | Single JSON envelope: `.response`, `.error`, `.denied_actions`, `.conversation_id`. |
| `--model <slug>` | Model from `agy models` (free to call). Some slugs embed effort (e.g. `gemini-4-neon-high`). |
| `--effort <level>` | `low\|medium\|high\|xhigh` on supported models. |
| Exit codes | `0` ok (check for empty response), `1` bad args/unknown model, `3` quota exhausted (`agy usage` checks quota). |

- Sign in once interactively with `agy`. Project instructions: `GEMINI.md`. Shared skills: `.agents/skills/`, global `~/.gemini/antigravity-cli/skills/`.
- Terms: run official unmodified `agy` only, never read or reuse OAuth tokens, send real agent tasks (not raw prompt-proxy calls), one user's account only.

## agy headless permission rules
In `-p` mode, `agy` cannot ask for approval. Every ungranted tool call fails silently (exit 0, empty `.response`, populated `.denied_actions`). **One denied command ends the entire turn.** The session survives: `delegate.mjs` resumes it up to twice with the same grants, keeps the cut turns as `stdout.denied-N.log` / `stderr.denied-N.log` and records `recovered` in `meta.json`. Reported usage is cumulative per session.

Pass grants in `--settings <file.json>`:
```json
{
  "permissions": {
    "allow": [
      "read_file(C:\\dev\\proj)",
      "read_file(C:\\dev\\proj\\.usta\\runs\\01)",
      "command(regex:(?s)^(node|npm\\.cmd|git status)( .*)?$)",
      "read_url(docs.python.org)"
    ]
  }
}
```
- `read_file(<abs dir>)`: directory prefix grant. Required for any file outside cwd (such as `task.md` in the run dir).
- `command(regex:<RE2>)`: allow matching shell commands. Plain prefix rules like `command(npm)` match the exact command line only and do NOT match `npm test`.
- Always start command regexes with `(?s)`: RE2 `.` excludes newlines, and agents frequently run multi-line `node -e "..."` commands.
- `read_url(<domain>)`: exact domain grant (no wildcards) for research runs (`delegate.mjs --allow-urls domain1,domain2`).

## OS notes
- **Windows `.cmd` shims**: PowerShell execution policy blocks `npm.ps1`, `npx.ps1`, and `pnpm.ps1` for both `agy` and Codex. Always instruct agents to call `npm.cmd`, `npx.cmd`, `pnpm.cmd`. `delegate.mjs` launches `node` + `@openai/codex/bin/codex.js` directly to bypass `cmd.exe` quoting issues.
- **Windows `MAX_PATH`**: Keep project roots ≤ 80 chars (e.g. `C:\dev\<proj>`). Long paths break git worktrees and `node_modules`. `subst` does not help (git resolves real paths); `core.longpaths` fixes git only. `preflight.mjs` warns above 80 chars.
- **Git Bash + `wsl.exe`**: MSYS path conversion rewrites `/mnt/c/...` arguments passed to `wsl.exe`. Call `wsl.exe` from PowerShell or set `MSYS_NO_PATHCONV=1`. Keep long WSL jobs attached because WSL stops when its last session exits.
- **PowerShell 5.1 quoting**: Inline JSON flags break under PowerShell 5.1 quoting. Always pass `--settings <file.json>` and pass long prompts via `task.md`. Copy skills into `.agents/skills/` rather than symlinking (Windows symlinks need admin or Developer Mode).
- **macOS / Linux process groups**: `delegate.mjs` spawns the child detached (`detached: true`) in its own process group so timeouts terminate the whole tree via `process.kill(-pid, 'SIGKILL')`. Windows uses `taskkill /T /F /PID`.

## Learned in the field (2026-12-16..21)
- **2026-12-16**: Git fails with "dubious ownership" when the Codex sandbox account owns `.git`. `delegate.mjs` injects `safe.directory` for that repo only in its own process tree.
- **2026-12-16**: `agy --mode plan` exits 0 with an empty `.response` after a refused shell command. `delegate.mjs` turns empty/denied output into `STATUS: BLOCKED` (exit 2).
- **2026-12-17**: Long app-managed paths break worktrees (`MAX_PATH`); `preflight.mjs` now checks path length.
- **2026-12-17**: `agy` headless denies ungranted calls silently and prefix `command()` rules fail; `--settings` with `read_file(dir)` + `command(regex:...)` fixes both.
- **2026-12-18**: Both `agy` and Codex hit blocked `.ps1` npm shims on Windows; `delegate.mjs` appends the `npm.cmd`/`npx.cmd`/`pnpm.cmd` hint for both agents.
- **2026-12-18**: Git Bash rewrites `/mnt/c/...` for `wsl.exe`; use PowerShell or `MSYS_NO_PATHCONV=1`.
- **2026-12-19**: RE2 `.` excluded newlines, denying multi-line `node -e` and aborting the whole `agy` turn (3.5 min lost). Fixed with `(?s)` in `DEFAULT_ALLOW`.
- **2026-12-19**: `agy` runs granted commands unsandboxed unless `--sandbox` is set; `delegate.mjs` now passes `--sandbox` in write mode.
- **2026-12-19**: Codex fails headless commands if user config sets `approval_policy=on-request`; `delegate.mjs` passes `-c approval_policy=never`. `-c model_reasoning_effort` shows deprecated in 0.177 help but works.
- **2026-12-20**: Codex `read-only` sandbox blocks temp/cache writes, breaking Vitest and `tsc -b`; read-only reviewers must inspect files, not run test runners.
- **2026-12-20**: Worktrees from `HEAD` contain committed files only (no `node_modules`); commit contracts first and tell agents to run `npm.cmd install` first.
- **2026-12-20**: Unpinned shelf coordinates matched across agents only by luck — contracts must pin every shared number. In ROS, `ament_python` packages need `tests_require=['pytest']` or `colcon test` runs 0 tests; Claude must run `colcon test`.
- **2026-12-21**: Cross-review caught 15 frontend + 5 backend real defects after both authors reported DONE with green tests; never skip the review loop.
- **2026-12-21**: Added `--resume` (`codex exec resume` / `agy --conversation`) with `sessionId` in `meta.json`, `--allow-urls` (`read_url(domain)`) for research, and observed new `gemini-helium-{low..xhigh}` slugs in `agy models`.
- **2026-12-31**: Three `agy` read runs in two projects came back empty because project instructions made it run `git status` first. `--mode plan` does honour `command(regex:...)` grants, so `delegate.mjs` now grants a strict read-only git list (`READ_ALLOW`) and resumes a denied turn. A narrated answer without a STATUS line after a denial is now BLOCKED.
