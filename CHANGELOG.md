# Changelog

## Unreleased

- agy read runs came back empty when a project's instructions made agy call `git status`: one denied shell call ends a headless turn. Read mode now grants a strict list of read-only git commands, and a turn cut short by a denial continues in the same session up to twice, with unchanged permissions and within the same timeout.
- An agy answer that only narrates before a denied call is reported as BLOCKED with the denied tool named.

## 2.4.1

- Stop malformed previews, misspelled budgets, stale worktrees and divergent staged outputs before they can invalidate a handoff. Reuse now checks executable permissions. Recheck existing 2.4.0 deliveries manually.
- Compare task sizes separately when labeled. Exclude changed metadata from new local verdicts. Add Intel Mac CI coverage alongside ARM.

## 2.4.0

- Preflight recommends a team from independent units, available tools, reviewer independence, quota signals and comparable local outcomes.
- Optional exact-file deliveries, same-tree review and explicit reuse of intact producers. Active run markers prevent accidental duplicate attempts.
- Bounded log excerpts, optional Playwright diagnostics and a reproducible booking evaluation. Clarified shell-free agy briefs after a live denial.
- Updated role guidance for concrete bug reproduction, dependency justification and scope review.

## 2.3.0

- Claude owns an implementation slice, with explicit handoffs, independent review and visual checks.
- Fanout uses successful DONE dependencies, optional per-plan token budgeting and local verified outcomes by task category. PARTIAL now stops downstream work and makes the plan exit 2.
- Hardened CLI discovery, worktree identity, writer isolation and dependency scheduling on Windows, macOS and Linux.

## 2.2.0

- Self-improvement loop: `references/self-improve.md` decides when a reported problem is an Usta update (caused by the skill, reproducible, general, not covered) and how to ship it: a tested change in a maintainer clone, or a lesson in `~/.usta/lessons.md` plus an upstream issue or pull request with the user's consent.
- Preflight reads `~/.usta/lessons.md`.

## 2.1.0 – 2026-12-21
- `fanout.mjs`: dependency-graph runner with parallel worktrees, parallelism cap, writer-conflict and cycle checks, quota stop per agent.
- `report.mjs`: run table as Markdown, JSON or HTML.
- `delegate.mjs`: `--resume`/`--message`, `--allow-urls`, `--no-sandbox`, `--dry-run`, `--json`; git content snapshots; quota detection no longer fooled by echoed prompts; Windows process-tree timeout.
- `preflight.mjs`: agy quota (`agy usage`), path-length warning, missing-binary vs sign-in distinction.
- Skill: "Use when / Not for" description, license and compatibility metadata, role presets, contract template, skill radar, model registry seed.
- Packaging: Claude Code plugin + marketplace manifests, MIT license, packaging tests, trigger eval set.
- Every prompt demands an exact `STATUS:` first line; the parser also reads headings and review verdicts (5 of 9 runs in one night had been misread).
- `meta.json` records token usage (Codex total, agy input/output/total); `report.mjs` shows it.
- Briefs: never bend the contract to pass a test; DECISIONS section; install dependencies in fresh worktrees.
- Playbooks: ground truth + EKF for robotics, typed stubs for parallel UI/core work, test hooks for games, worktree pitfalls.
- Verified on Windows (Node 24) and Linux (Node 18): 86 tests.
- PowerShell scripts removed: Node scripts run on Windows, macOS and Linux.

## 2.0.0 – 2026-12-20
- Rewrite of the PowerShell prototype as zero-dependency Node scripts with tests and a CI matrix.
