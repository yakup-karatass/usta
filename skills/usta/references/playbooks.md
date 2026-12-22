# Playbooks

Pick the closest playbook, adapt it to the project, and keep briefs short. Combine with `assets/contract-template.md` and `assets/roles/*.md`.

## Visual checks for web and mobile

Start with the user's references, real content and the project's existing components. Identify the primary action and a visual priority tied to the product. For a timetable, prioritize scan-friendly aligned times and route changes. For a gallery, let image scale and cropping lead. Use a consistent type scale, spacing rhythm and contrast. Remove decorative cards, badges, gradients, placeholder copy and invented metrics that compete with the task.

Have one owner build the visual system. Claude implements a distinct interaction such as preserving input after a failed save. Check the rendered flow at a narrow and a wide viewport with long localized text, empty/loading/error states, focus order and keyboard input. Compare screenshots against the reference or stated intent, fix the largest mismatch and recheck. If rendering is unavailable, state exactly which visual checks remain. Avoid a second full implementation just to compare styles.

### Optional local browser check

Run `node <skill>/scripts/ui-check.mjs http://127.0.0.1:3000/cart "#checkout"` from a trusted project that already has Playwright and Chromium. Add `--chrome` for installed Chrome. Use a local fixture with synthetic data. Screenshots stay under `.usta/ui/`. The two viewports (390×844, 1440×900) check horizontal overflow, missing image alt attributes, page errors and optional primary control actionability without clicking it. Other origins are blocked by the route handler, so fonts and APIs on other ports can affect the result. This is a diagnostic, not a network sandbox. Exit 2 means findings or incomplete coverage. Inspect both captures and test the actual action separately. Never send private captures to another provider without authorization.

## Web app
1. **Contract**: Claude writes and commits `CONTRACT.md` (routes, error codes, shared types, ports, validation limits) and minimal scaffold.
2. **Parallel build**: Split API/backend and UI/frontend into separate worktrees (`worktree: true`). Claude implements the app shell and retry behavior in separate paths. Assign the API and UI by demonstrated strengths. Tell each brief to install deps first (`npm.cmd install` on Windows) because fresh worktrees have no `node_modules`.
3. **Cross-review**: Run the opposite agent in `read` mode on each author's worktree using `assets/roles/reviewer.md`.
4. **Fix loop**: Send triaged findings back to the original author using `assets/roles/fixer.md`.
5. **Integrate & E2E**: Claude merges branches, regenerates lockfiles at root if both touched them, runs typecheck/build/unit tests, and runs real browser E2E.

## Robotics / simulation
Subagents cannot reach WSL, Docker, ROS, or Gazebo.
1. **Contract**: Pin every coordinate, pose, frame name, TF parent/child, topic/service/action name, message type, unit, and safety limit. Never leave coordinates open.
2. **Delegate pure logic + config**: Agents write pure Python/C++ algorithms, URDF/SDF/YAML configs, and unit tests on synthetic inputs.
3. **Verify in ROS/Gazebo**: Claude runs `colcon build`, `colcon test`, and simulation launches. Note: `ament_python` packages need `tests_require=['pytest']` in `setup.py` or `colcon test` runs 0 tests — agents without ROS cannot catch this.
4. **Ground truth from day one**: publish the robot's true pose from the simulator (Gazebo `OdometryPublisher` bridged to `/ground_truth`) and log it next to odom in the mission check. In PatrolBot an "avoidance bug" was 2 m of wheel-odometry drift; fusing wheel velocity with IMU yaw (`robot_localization` EKF) fixed it. Check sensors and odometry before sending the logic author a bug report.
5. **Clean runs**: kill stale `gz sim` servers before each run and set a unique `GZ_PARTITION`; an orphaned server silently shares topics with the next run.

## Mobile
1. **Contract**: Pin state shapes, API client interface, navigation routes, storage keys, and layout tokens.
2. **Split domain/data vs UI**: Run domain logic, repositories, and state tests in one worktree and UI screens/components in another. Commit the domain API and repository interface as typed stubs first (`throw new Error('not implemented')`), so the UI agent codes against fixed signatures while the core agent fills them.
3. **Verify**: Agents run unit and component tests. Export a web build (e.g. Expo Web / Flutter Web) so Claude can run automated browser E2E before final checks on a real simulator or device.

## Game
1. **Contract**: Pin tick rate, coordinate system, hitbox dimensions, entity IDs, state snapshot schema, and asset filenames.
2. **Core vs rendering**: Keep game rules, physics, collision, and seeded RNG in an engine-free core package with deterministic unit tests. Put rendering, audio, and input bindings in a separate worktree that reads core state.
3. **Test hooks**: specify a `?test=1&seed=<n>` mode exposing state and a `predict` helper from the core; Claude's e2e drives a bot through it instead of guessing timings.
4. **Assets & verify**: Generate sprites, icons, or textures with Codex `$imagegen` (`assets/roles/imagegen.md`). Claude runs the playable build and checks visuals, controls, and frame pacing.

## Research
1. Define exact questions, required table columns, and citation format (`assets/roles/researcher.md`).
2. Run `agy` in `read` mode for whole repos, large logs, or web documentation. Grant exact domains with `--allow-urls docs.example.com,github.com` (no wildcards; translates to `read_url(<domain>)`). Use Codex `read` for deep code tracing.
3. Claude verifies claims against primary sources before acting or answering the user.

## Docs, PDF, slides
- **Reading large PDFs/logs**: Run `agy` (`read`) to produce a structured digest file; Claude reads the digest only.
- **Drafting `.docx`/`.pdf`/`.pptx`**: Claude owns structure, narrative, and final assembly; delegate section drafts, tables, or reference pages to Codex or agy.
- **Visuals**: Generate diagrams/illustrations with Codex `$imagegen` into the project's assets folder. Claude reviews every final user-facing page.

## Testing
1. Delegate test authoring (`assets/roles/tester.md`, `write`) with exact target paths, contract behaviours, and test command.
2. Run the other agent (`read`) for a gap/mutation review: "which contract rules, edge cases, or error paths have no test?"
3. Claude runs the full suite and rejects flaky, timing-dependent, or tautological tests.

## The review loop
Cross-review finds real defects even after authors report DONE with green tests.
1. **Review**: Assign the agent that did NOT write the code, `--access read`, pointed at the author's worktree, using `assets/roles/reviewer.md`. Tell reviewers to read files only — never run test runners in read-only sandboxes.
2. **Triage**: Claude reads `report.md`, drops false positives or out-of-scope items, and formats the numbered findings list.
3. **Fix**: Assign the original author (`--access write`) in the same worktree using `assets/roles/fixer.md` (one line per finding, regression test per HIGH/MEDIUM, reject with reason allowed).
4. **Verify**: Claude checks `diff-stat.txt`, inspects risky hunks, and runs tests/build directly. Cap at 2 fix rounds; after 2 failures, take over or switch model/agent.

## Acceptance tests that bite back
A hard acceptance test in a brief ("the bot must reach 30 points") can push an agent to quietly bend the contract to pass it (in Orbit Hop, Codex squeezed planet placement into a narrow column). In every brief with such a test, add "Do not narrow or change any contract rule to make this test pass; report the conflict instead", and read the report's DECISIONS section as carefully as the diff.

## Worktree pitfalls
- Test runners scan `.usta/wt/**` from the main checkout and run every test twice; exclude it (`<rootDir>/.usta/` in Jest, `exclude: ['.usta/**']` in Vitest). An unrooted `/.usta/` pattern also matches inside the worktree itself and hides all tests there.
- Tool state folders (`.omc/`, `.cache/`) end up in `git add -A`; ignore them before the first commit.
- Write `.gitattributes` with `* text=auto eol=lf` on Windows; Python text mode and some agents write CRLF, which breaks shebangs.

## Fanout plans
Use `node <skill>/scripts/fanout.mjs --plan .usta/plan.json` to run multiple briefs in dependency order with a concurrency cap. Check waves first with `--dry-run`.

```json
{
  "maxParallel": 3,
  "defaults": { "access": "write", "timeoutMin": 30 },
  "tasks": [
    { "id": "01-api", "agent": "codex", "model": "gpt-6.3-astra", "effort": "high", "worktree": true },
    { "id": "02-web", "agent": "agy", "model": "gemini-4-neon-high", "worktree": true },
    { "id": "03-review-api", "agent": "agy", "access": "read", "model": "gemini-4-neon-high",
      "workDir": ".usta/wt/01-api", "dependsOn": ["01-api"] },
    { "id": "04-review-web", "agent": "codex", "access": "read", "model": "gpt-6.3-astra",
      "effort": "high", "workDir": ".usta/wt/02-web", "dependsOn": ["02-web"] }
  ]
}
```

- Every task needs a brief at `.usta/runs/<id>/task.md`.
- `"worktree": true` creates `.usta/wt/<id>` on branch `usta/<id>` from `HEAD`. Never share a tree between two parallel write tasks.
- A task whose dependency did not exit successfully with `DONE` is `SKIPPED`. If an agent hits quota/auth (exit 3), no further tasks start on that agent.
- Summary JSON is written to `.usta/fanout-<timestamp>.json`.

## Verified handoffs and recovery

Use `outputs` on a clean isolated writer at the project HEAD with an exact list of Git-visible changes, including its tests. Names are worktree-relative with forward slashes. Files must be nonempty regular files up to 16 MiB each. Deletions, extra files, ignored outputs, links, conflicting staged versions, missing Git evidence and commits are unsupported. Use an ordinary worktree plus manual inspection for migrations or open-ended edits. Ignored files are outside Git scope checks. Treat the checkout as untrusted.

A read-only task with `"from":"api"` implicitly depends on api, must use a different CLI, and runs in the producer's tree. Usta compares file contents and base revision before and after review. Do not merge, modify or remove that tree between steps. This verifies file identity only. Run the acceptance tests in a suitable environment and check review findings before integration.

On interruption, first confirm there are no running writers. A `running.json` in the run directory marks an active or interrupted attempt. Check the recorded PID and descendants. If still uncertain, leave the tree alone. After confirming termination, preserve the logs and move the stale marker aside before attempting a resume. Inspect the diff and `.usta/runs/<id>/delivery.json`. To preserve independently completed outputs, keep the exact task and brief, remove unrelated completed tasks and give pending attempts fresh IDs. Run `node <skill>/scripts/fanout.mjs --plan .usta/plan.json --reuse api,ui --dry-run`, then omit `--dry-run`. A mismatch stops the invocation before dispatch. Reuse is local to the checkout, for independent producers only. Any unlisted task is eligible to run again. Previous usage stays in the old report. Never rely on receipts supplied by someone else.

If a worker stalls, capture the smallest reproducer, check its session ID and read the first relevant failure. Fix setup locally. Resume a known session with only the changed instructions if safe. For quota, stop that provider, inspect partial edits, then let Claude or another available provider own a fresh isolated task. Never start a second writer while the first might still be running.

## Choosing a team

`preflight.mjs --route implementation --units 3 --json` returns an advisory team without invoking paid model turns. Count independent units including the lead. A small edit stays with Claude. For reviews pass `--route review --author codex` (or agy/claude). The recommendation excludes the author, unavailable workers and agy with a low quota warning. Confirm candidate slugs separately. A supplied pair of model names uses at least three independent local verdicts per model over the last 30 days, matched on category, access and optional size. Use the same `--size small|medium|large` when recording and routing. Size represents effort within a work unit. Units count independent parts. Unlabeled samples stay separate. Rank by (passes + 1) / (attempts + 2), using mean reported tokens only on ties with complete measurements. Token accounting differs by provider. Sparse data falls back to the task default. No history may override user instructions.

## Simplicity check

For a substantial change, map each new file and dependency to an acceptance case. Inspect imports, project conventions and the existing dependency graph before adding a library. Ask whether removing a layer would preserve behavior, error handling, tests and readability. Remove dead branches and unused exports introduced in this task. Confirm with the same tests. Retain necessary accessibility, validation and recovery code regardless of line count.

## Cost discipline
- Default effort to `medium`; use `high`/`xhigh` for complex modules, cross-reviews, or retries.
- Route bulk/mechanical edits to small models (`gpt-6-luna` or `agy` Hydrogen) at `low` effort.
- Run one cross-review per meaningful work package, not per tiny edit.
- Continue interrupted or timed-out runs with `delegate.mjs --resume <sessionId>` (from `meta.json`) instead of restarting from scratch.
- If writing the brief takes longer than making the edit, do the edit yourself.
