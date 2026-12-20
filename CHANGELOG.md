# Changelog

## 2.1.0 – 2026-12-21
- `fanout.mjs`: dependency-graph runner with parallel worktrees, parallelism cap, writer-conflict and cycle checks, quota stop per agent.
- `report.mjs`: run table as Markdown, JSON or HTML.
- `delegate.mjs`: `--resume`/`--message`, `--allow-urls`, `--no-sandbox`, `--dry-run`, `--json`; git content snapshots; quota detection no longer fooled by echoed prompts; Windows process-tree timeout.
- `preflight.mjs`: agy quota (`agy usage`), path-length warning, missing-binary vs sign-in distinction.
- Skill: "Use when / Not for" description, license and compatibility metadata, role presets, contract template, skill radar, model registry seed.
- Packaging: Claude Code plugin + marketplace manifests, MIT license, packaging tests, trigger eval set.
- PowerShell scripts removed: Node scripts run on Windows, macOS and Linux.

## 2.0.0 – 2026-12-20
- Rewrite of the PowerShell prototype as zero-dependency Node scripts with tests and a CI matrix.
