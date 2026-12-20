# Playbooks (pick one, adapt, keep briefs short)

## New project / feature
1. Claude: spec + architecture + task list (each task = one brief, disjoint file scopes).
2. Codex (write, worktree per task): implement tasks in parallel where scopes don't overlap.
3. agy (read): review each diff against the spec; Claude merges findings.
4. Claude: integrate, run full test suite, final review.

## Bug hunt
1. Claude reproduces or writes a failing test.
2. Codex (write, effort high): fix with minimal change; must make the failing test pass.
3. agy (read): "find other places with the same bug pattern". Claude decides follow-ups.

## Research / literature / tech comparison
1. Claude: define questions and output format (table columns, sources required).
2. agy (read) for large document sets or whole repos; Codex (read) for code-level investigation.
3. Claude verifies sources, resolves conflicts, writes the final answer. Never forward unverified claims.

## Documents, PDF, slides
- Reading a huge PDF/log: agy (read) → structured summary file; Claude reads the summary only.
- Generating .docx/.pdf/.pptx: Claude owns structure and content; delegate bulk drafting of sections or data tables to Codex; Claude does the final pass with its own docx/pdf/pptx skills.
- Images for docs/slides: Codex `$imagegen`, saved into the project's assets folder.

## Testing
- Codex (write): write tests for module X to reach the stated coverage; must run them.
- agy (read): mutation-style review "which behaviours are untested?".
- Claude: runs everything, rejects flaky or tautological tests.

## Skill hunting / creating
- Use the skill-forge skill. Subagents may draft or evaluate skills, but only Claude installs them, after vetting.

## Cost discipline
- Default effort `medium`; raise to `high/xhigh` only for hard reasoning or after a failed round.
- Small model / low effort for mechanical work.
- One cross-review per significant change, not per tiny edit.
- If a brief takes longer to write than the work, do the work yourself.
