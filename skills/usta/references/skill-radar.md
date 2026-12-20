# Skill radar

Usta does not bundle other skills. It knows where good ones live, vets them before recommending, and hands them to Codex/agy when a brief needs them. Entries are pointers, not endorsements of a specific version: check the repository's current state before recommending.

## 1. Check what is already installed

- Claude Code: the skill list in the session context; `~/.claude/skills/`, `<project>/.claude/skills/`, and plugin skills.
- Codex and agy: `<project>/.agents/skills/` (both load it), `~/.codex/skills/` (Codex), `~/.gemini/antigravity/skills/` or the path `agy --help` names (agy).

Prefer an installed skill over a new one.

## 2. Where to look, by need

| Need | Look at | Notes |
|---|---|---|
| Office files: PDF, DOCX, XLSX, PPTX | `anthropics/skills` (document skills) | Official. Python-based; the agent needs Python in its sandbox |
| Writing or improving a skill, evals for it | `anthropics/skills` skill-creator; `obra/superpowers` writing-skills | Use when changing Usta itself |
| Test-driven development, debugging discipline, plans | `obra/superpowers` | Process skills; copy the one you need into `.agents/skills/` for an agent that writes code |
| Web app testing with a real browser | `anthropics/skills` webapp-testing; Playwright | Claude runs the browser; agents write the specs |
| Frontend visual quality | `anthropics/skills` frontend-design | Give it to the UI agent with the contract |
| MCP server building | `anthropics/skills` mcp-builder | |
| Finding more skills | `npx skills find <keyword>` (skills.sh registry), GitHub topic `claude-skills` | Vet everything found this way |

## 3. Vetting checklist (all must pass before recommending)

1. **Source**: a known publisher or a repository with real history (commits over months, issues answered). Stars alone prove nothing.
2. **Read every file** the skill would load or run: SKILL.md, references, scripts. Nothing fetches and runs remote code, reads credentials, or phones home.
3. **No safety downgrades**: no `--dangerously-*`, `yolo`, `danger-full-access`, auto-approve or permission-bypass instructions.
4. **License** allows the use (MIT, Apache-2.0, BSD or similar). Note it in the recommendation.
5. **Fits the platform**: works on the user's OS (no bash-only installer on Windows, no hard-coded `/tmp`).
6. **Pins a version**: recommend a tag or commit, not a moving branch.

If any check fails, say which one and do not recommend it.

## 4. Recommending and installing

- Tell the user what the skill does, why this task needs it, its source and license, and the exact install command. Install only after they agree.
- Never install silently and never modify the user's global skill folders without asking.

## 5. Handing a skill to Codex or agy

1. Copy the vetted skill folder into `<project>/.agents/skills/<name>/` in the agent's worktree, or commit it before creating worktrees.
2. Name it in the brief: "Use the skill at `.agents/skills/<name>/SKILL.md` for X."
3. If the skill runs scripts, add their commands to `--allow-commands` for agy.
4. Remove the copy before merging if it should not ship with the project.
