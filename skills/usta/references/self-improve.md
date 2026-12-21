# Improving Usta itself

Usta learns from the projects it runs in. When a user describes a problem, or a run goes wrong, decide whether the cause is the project or Usta. Only the second kind changes the skill.

## Is this an Usta update?

Change the skill only when all four hold:

1. **Caused by Usta.** A wrong or outdated flag, a script bug, guidance that led an agent astray, a missing step that every project of that kind needs. A bug in the user's own code is not one.
2. **Reproducible.** You can point to the evidence: command output, a run dir under `.usta/runs/`, a failing test.
3. **General.** It would hit another user on another project. One-off project quirks go in that project's `AGENTS.md`, not in Usta.
4. **Not already covered.** Search `SKILL.md`, `references/` and `CHANGELOG.md` first. If the rule exists but was ignored, sharpen its wording instead of adding a second rule.

If any fails, fix the project and move on.

## Where the change goes

Find out which copy you can edit:

- **Maintainer clone.** `~/.usta/dev` holds the path of a git clone of the Usta repository (one line), or the skill folder itself is inside a git work tree whose remote is the Usta repository. Edit that clone.
- **Installed copy only.** Never patch the installed skill silently: the next update overwrites it, and the user did not ask for it. Append the lesson to `~/.usta/lessons.md` as a `## YYYY-MM-DD <title>` entry with symptom, evidence and proposed change. Preflight lists those entries so the lesson still applies before it ships. Then offer the user to send it upstream (below).

## Making the change (maintainer clone)

1. Smallest change that fixes the cause. Prefer sharpening an existing line over adding a section.
2. Script change: add or update a test in `tests/` that fails without the fix. Run `npm test`; every test must pass.
3. Add a line to `CHANGELOG.md` under an `Unreleased` heading, saying what broke and what changed.
4. Commit on a branch named `fix/<topic>` or `learn/<topic>`. Do not bump the version: releases bump it.
5. Tell the user what changed and why, in two lines. Do not push, open a pull request or publish without the user's explicit yes.

## Sending it upstream

Only with the user's explicit yes, and only through the user's own `gh` login:

- A fix you made: push the branch and open a pull request against the Usta repository.
- A lesson without a fix: open an issue with the symptom, evidence and proposed change.

Before sending, remove anything private: paths with user names, project names, emails, tokens, internal URLs, code the user has not agreed to share. Show the user the final text first.
