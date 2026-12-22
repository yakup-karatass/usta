# Usta evaluations

The core tests, browser regression and model pilot answer different questions. No live CLI is launched by `npm test`. Keep generated work outside the repository and never publish prompts containing private project information, auth logs, session identifiers or screenshots with real data.

## Repeatable checks

- `node evals/dispatch.mjs` scores 20 deterministic routing cases using the production recommendation function. The host's split, availability and historical outcomes are synthetic. It checks that a single cohesive task stays local, reviewers differ from authors, low quota excludes workers and comparable history can change selection. It does not measure prompt interpretation, throughput or model quality.

- `npm test` exercises real Git worktrees and deterministic fake workers. It covers delivery integrity, review isolation, interrupted work, model selection, error handling and compact logs. `triggers.json` is a set of proposed activation prompts. Its packaging test checks structure and balance only.
- `node evals/ui.mjs` starts a disposable loopback site and checks a good page and a deliberately broken page. It requires an existing Playwright installation with Chromium. Append `--chrome` for installed Chrome. Inspect the captures under `.usta/ui/`. The probe checks layout and control actionability. A person must still judge visual quality.
- `node skills/usta/scripts/report.mjs --compact <file>` can be compared against the original log by byte count. Check that the original failure and its location survive. Never use the excerpt as a substitute for the test process exit code.

## Booking pilot

This is a controlled code-generation exercise with a fixed split. It measures the integrated files. The external operator handles dispatch, inspection and assembly, so this does not score autonomous planning. Only run unfamiliar generated code after review in a disposable environment with no secrets.

1. From this repository, run `node evals/booking.mjs init ../booking-solo` and `node evals/booking.mjs init ../booking-team`. Each command creates a new local Git repository with the same initial files. Never reuse a trial directory.
2. In solo, give Claude only CONTRACT.md and the three implementation files. Ask it to implement the contract alone. In team, give the same Claude model the same contract and responsibility for booking.mjs only. Keep its tools, settings, time limits and access comparable. Do not disclose the grader.
3. In the team trial run `node <skill>/scripts/fanout.mjs --plan .usta/plan.json` while Claude works. Use an absolute path for `<skill>`. Codex implements slots, agy implements fees and independently inspects slots. This step uses real accounts and quotas. Record failures before any recovery.
4. Inspect the two isolated diffs, scope, review report and contract. Copy only approved slots.mjs and fee.mjs from their respective `.usta/wt/<id>/` directories into the team trial root. Preserve original reports and account for retries.
5. From this repository run `node evals/booking.mjs grade ../booking-solo` and `node evals/booking.mjs grade ../booking-team`. The grader executes generated modules and checks 55 cases including invalid intervals, overlap, mutation, overflow, zero price and error precedence. Missing exports or changed contracts fail the run.

## Observed pilot · 2026-12-22

One paired trial on macOS arm64, with Claude Code 2.1.316 (Haiku), Codex CLI 0.179.0 and agy 1.6.2. Worker models used CLI defaults. The experiment used a local Claude test budget of USD 1 per arm, never a runtime default.

| Arm | First attempt | After recovery | Observed model execution |
|---|---|---|---|
| Claude alone | 55/55 | No retry | ~14 s |
| Usta fixed split | Incomplete fee module | 55/55 | ~69 s for initial worker plan including review, then ~55 s for recovery |

The team lead ran concurrently. Times exclude operator inspection, integration, setup and grading. agy requested a denied shell command. We clarified the no-command instruction, kept the same sandbox and resumed the existing conversation. Verified slots were reused and the finished review was omitted from the retry. This is an assisted recovery, with a prompt change between attempts. Worker reports showed 4,379 tokens for slots, 15,205 for the blocked fee attempt, 22,820 for review and 45,370 on the resumed conversation. Provider counters and resumed context may overlap. We do not add them into a price or claim a percentage saving. The same two sets of files passed on Node 18, 22 and 24. Those are compatibility checks, not independent model trials.

The solo run was faster on this small task. Use the local path for cohesive work. Before generalizing, repeat with fresh trials on several sizes of task and fixed model versions. Publish every failed attempt, independent checks, operator time, rate of retries, per-provider usage coverage and median end-to-end time. Keep CI test counts separate from model success rates.
