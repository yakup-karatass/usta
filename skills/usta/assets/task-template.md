# Task <id>

## Goal
<one sentence>

## Context
- Project root: <path>. Read first: <paths, max ~5>.
- Relevant skill(s): <.agents/skills/<name>/SKILL.md or none>

- Handoff (if shared): <producer → consumer, interface path, example input → expected output>
- UI (if relevant): <design reference, real content, narrow/wide checks, key interaction and failure state>

## Scope
- You may change: <paths/globs>
- Do NOT change: <paths/globs>, lockfiles unless required, CI config, secrets, .env files.
- Do not push, publish, deploy, install global packages, or delete files outside the scope.

## Acceptance criteria
1. <observable result>
2. <tests that must pass: exact command>
3. <style/convention to follow>
- Never narrow or change a contract rule to make a test pass; report the conflict instead.
- Follow the existing project setup only if dependencies are needed. Identify any new dependency and its concrete purpose.

## Steps you may take
- Read code, run: <test/lint/build commands>.
- Stop on conflicting contract requirements. For reversible details, choose the simplest existing pattern. Send a short delta with file and line references instead of pasting full logs.

## Final report (your last message, aim for 12 lines, preserve essential evidence, max 40 lines, exactly this shape)
STATUS: DONE | PARTIAL | BLOCKED   (first line, exactly one of these words)
SUMMARY: <outcome and next consumer action, 1–2 lines>
DECISIONS: <anything the contract left open and what you chose, or "none">
CHANGED FILES: <path – one-line reason>
COMMANDS RUN: <command → result>
OPEN ISSUES / RISKS: <bullets or "none">
