# Model registry
Last refreshed: 2026-12-13 (seed copy; Gemini Helium slugs added 2026-12-21). Refresh after 7 days. Verify slugs with `agy models` and Codex `/model`.

## Codex CLI (ChatGPT sign-in)
| Model | Use for | Notes |
|---|---|---|
| gpt-6.3-astra | Flagship: hardest coding, frontend/visual design, long autonomous work, audio/video understanding | Released 2026-12-11. OpenAI: 3x more usage vs 6.2 Astra on Plus/Pro/Business; Persistent mode in Codex; claims lowest cost per task at medium effort (vendor claim). |
| gpt-6.2-sol | Everyday coding and writing; good default for routine briefs | CLI default since ~v0.169–0.171; ~500K context in Codex catalog. |
| gpt-6.1-terra | Visual understanding, computer use, fast writing | |
| gpt-6-luna | Cheap, fast, high-volume extraction/transformation/mechanical edits | No `ultra` effort. |
| gpt-6.2-astra, gpt-6-astra, gpt-6.1-sol | Previous generation | Use only if newer is unavailable. |

Effort: low, medium, high, xhigh, max; `ultra` (splits work across subagents) on all but Luna.
Images: `$imagegen` (gpt-image family) via subscription.

## Antigravity CLI (Google sign-in)
| Model | Use for | Notes |
|---|---|---|
| Gemini 4 Neon | Default on paid plans; huge-context reading, reviews, general agent work | Up to 512K context in Antigravity. Effort low–xhigh. Needs paid Google AI Pro/Ultra. |
| Gemini 4 Carbon | Long software-engineering tasks, escalation when Neon stalls | Heavier quota burn; effort low–high. Paid plans. |
| Gemini 4 Hydrogen | Fast, cheap bulk work; executor role | Available on all plans (free default). Effort low–xhigh. |
| Gemini Helium (`gemini-helium-low\|medium\|high\|xhigh`) | Unknown — unverified, test before routing | Seen in `agy models` on 2026-12-21. Role and quota cost unverified. |
| Orchestrator (planner + executor) | Multi-step tasks inside one agy run | Planner Neon/Carbon, executor Hydrogen by default. |
| Gemini 4 Argon | — | Enterprise only as of 2026-12-10. |
| Claude models in agy | Do not use | We are already Claude; wastes Google quota. |

Slugs may embed effort (e.g. `gemini-4-neon-high`) — check `agy models`.

## Routing defaults
| Task class | Agent / model / effort |
|---|---|
| Implementation (feature, module) | Codex gpt-6.3-astra / medium (high on retry) |
| Routine edits, boilerplate, tests for simple code | Codex gpt-6.2-sol / medium |
| Mechanical bulk edits, extraction | Codex gpt-6-luna / low or agy Hydrogen / low |
| Whole-repo or huge-document reading | agy Neon / medium, read |
| Independent review of Codex work | agy Neon / high, read |
| Independent review of agy work | Codex gpt-6.3-astra / high, read |
| Images | Codex $imagegen |

## User plan notes
- Fill in: ChatGPT plan = ?, Google AI plan = ? (affects Neon/Carbon access and quotas).
