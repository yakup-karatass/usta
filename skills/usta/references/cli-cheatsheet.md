# CLI cheatsheet (verified 2026-12-13; re-check with `--help` after updates)

## Codex CLI (`codex`, npm `@openai/codex`)
- Headless: `codex exec "<prompt>"`. Default sandbox is read-only.
- Edits: `--sandbox workspace-write`. Never `danger-full-access`. `--full-auto` is deprecated/removed: do not use.
- Model / effort: `-m <model>` and `-c model_reasoning_effort="<low|medium|high|xhigh|max|ultra>"` (ultra fans out to subagents; not on small models). `-c` is marked deprecated in 0.177 help but still works; no dedicated effort flag yet.
- Final message to file: `-o <path>` (`--output-last-message`). JSON event stream: `--json`. Structured output: `--output-schema schema.json`.
- Resume: `codex exec resume --last "<follow-up>"`.
- Outside a git repo add `--skip-git-repo-check`.
- Images: built-in `$imagegen` skill (subscription quota, no API key). Prompt example: `$imagegen Create a 1024x1024 flat icon of ... Save it to assets/icon.png`.
- Skills: repo `<project>/.agents/skills/<name>/SKILL.md`; user scope `~/.codex/skills/`. Project guidance: `AGENTS.md`.
- Model list: `/model` in the TUI, or the model-radar registry.

## Antigravity CLI (`agy`, Windows binary `%LOCALAPPDATA%\agy\bin\agy.exe`)
- Headless: `agy -p "<prompt>"` (aliases `--print`, `--prompt`). stdout = answer, stderr = diagnostics.
- Pin the mode in scripts: `--mode plan` (read-only review/planning) or `--mode accept-edits` (edits). Since v1.5.7 headless defaults to `auto` where available, so always pass `--mode`.
- `--output-format json` gives one envelope (answer in `.response`, plus status/error fields). `stream-json` for NDJSON.
- `--model <slug>` from `agy models` (free to call). `--effort low|medium|high|xhigh` on supported models; some slugs already embed effort (e.g. `...-high`), check `agy models`.
- `--add-dir <path>` adds workspace dirs. `--json-schema` forces structured output.
- Exit codes: 1 bad args/unknown model, 3 quota exhausted. `agy usage` shows remaining quota.
- Skills: workspace `.agents/skills/`, global `~/.gemini/antigravity-cli/skills/`. Settings `~/.gemini/antigravity-cli/settings.json`. `/skills reload` in TUI.
- Must be logged in once interactively (`agy`) before headless use.
- Headless permissions: `-p` cannot ask, so every tool call that needs approval is silently denied (exit 0, empty `response`, `denied_actions` in the JSON). Grant up front with `--settings <file.json>` (session only, never saved; inline JSON breaks under PowerShell 5.1 quoting, so pass a file):
  `{"permissions":{"allow":["read_file(C:\\abs\\dir)","command(regex:^(npm\\.cmd|node)( .*)?$)"]}}`
  - `read_file(<abs dir>)` is a directory prefix. Needed for any file outside the launch dir (e.g. the brief in the main tree).
  - `command(<x>)` matches the exact command line only; `command(npm)` does NOT allow `npm test`. Use `command(regex:<RE2>)`.
  - `delegate.ps1` writes `agy-settings.json` into the run dir from `-AllowCommands`.
- agy's shell on Windows is PowerShell with the user's execution policy: `npm`/`npx` resolve to blocked `.ps1` shims. Tell it to call `npm.cmd`/`npx.cmd`.
- `--sandbox` restricts the terminal further; it does not replace allow rules.
- Terms (Section 6): calling the unmodified CLI headless or as a subagent from another harness is permitted; reusing its OAuth tokens, modifying the runtime, using it as a raw model proxy, or sharing one account across people is not.

## Windows notes
- Keep project paths short (e.g. `C:\dev\<proj>`). App-managed folders under `%LOCALAPPDATA%` can exceed MAX_PATH: git fails with "Filename too long", worktrees inherit the long path, `subst` does not help (git resolves the real path). `git config core.longpaths true` fixes git only, not every tool.
- Call `codex.cmd` (npm shim) from scripts; `codex` works in interactive shells.
- Pass long prompts by file: tell the agent "Read .usta/runs/<id>/task.md and do it". Avoid quoting multi-line text on the command line.
- PowerShell 5.1: write files with `-Encoding UTF8`.
- Shared skill folder for both agents in a project: `.agents/skills/`. Claude Code uses `.claude/skills/`; copy (not symlink, Windows symlinks need admin/dev mode) when sharing.

## Learned in use
- 2026-12-16: git answers "dubious ownership" when the Codex sandbox account owns `.git`. `delegate.ps1` now trusts the repository for its own process tree only; before that the scope check was skipped without a word.
- 2026-12-16: `agy --mode plan` can exit 0 with an empty `response` after a refused shell command (`denied_actions` in the JSON). The script now reports BLOCKED and exits 2.
- A worktree contains committed files only. Uncommitted work in the main tree is invisible to the agent: name what is missing in the brief.
- Long WSL jobs: start them from an attached background `wsl.exe` call, because WSL shuts down when its last session ends.
