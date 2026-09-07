# 2026-06-27 — WA + SAA-C03 audit & phases 10-14

> **Renumbering note (2026-07-06):** phases were renumbered into execution order after this entry was written. The "phases 10-14" referenced here are **Phases 12-16** in the current `doc/PHASES_PLAN.md`; inline notes on "Phases 5/7/8" are now on Phases 7/9/10. See the old→new mapping in the 2026-07-06 memory entry.

- **Type:** audit
- **Phase:** n/a (added 5 new optional phases: 10, 11, 12, 13, 14)
- **Components:** docs

## What changed

Audited the 6 CDK constructs (`networking`, `cache`, `storage`, `security`, `identity`, `ssm-tunnel`), `config.ts`, `stack.ts`, and the entry point against the 4 SAA-C03 exam domains and the 4 Well-Architected pillars (using the docs downloaded in `docs/saa-c03/`). Found **18 gaps** and proposed 5 new optional phases (10-14) plus inline notes on Phases 5/7/8. Added a new `## Audit Findings` section to `doc/PHASES_PLAN.md`.

## Why

The project already had 9 phases planned and a full `PROJECT_OVERVIEW_SAA_C03.md` mapping, but a line-by-line audit against the actual constructs was missing. Several exam-relevant items (e.g., Redis TLS, S3 Gateway endpoint, Cognito MFA, Multi-AZ Redis) were not yet on the roadmap.

## Files touched

- `doc/PHASES_PLAN.md` — added 5 rows to the Status Overview table; inline notes on Phases 5/7/8; new `## Audit Findings` section with master table of 18 gaps; full detail for Phases 10-14; low-priority backlog.
- `docs/saa-c03/` — already present (regenerable via `aws-docs-to-markdown.sh`).
- `AGENTS.md` — appended `## Language Convention` (English for docs, code comments, code) + `## Memory Protocol`.
- `doc/memory/` — new: `INDEX.md`, `TEMPLATE.md`, this entry.
- `.opencode/skills/learning-saa-c03/SKILL.md` — new: SAA-C03 study assistant skill.
- `~/.config/opencode/commands/memory.md`, `recall.md` — new global commands.

## Key decision

- All 5 new phases are **flag-gated with `ENABLE_*=false` default in dev** (dev stays ephemeral and cheap; prod toggles the flags on before cutover).
- 16 of 18 gaps become new phases (10-14) or inline notes; 2 stay as **Low** backlog items (L1 custom NACLs folded into Phase 7; L2 egress SG hardening documented, not phased).
- AGENTS.md enforces **English** for docs, code comments, and code (identifiers, strings, logs) going forward; existing Spanish comments/strings are not migrated (avoids noisy diff and risk).
- Memory system introduced: `doc/memory/` (project-local) + global commands `~/.config/opencode/commands/{memory,recall}.md` + skill `.opencode/skills/learning-saa-c03/SKILL.md` for SAA-C03 study.

## Verification

- [x] All 18 gaps mapped to a WA Best Practice code + SAA-C03 Domain/Task (cross-checked against `docs/saa-c03/domains/*.md`).
- [x] `doc/PHASES_PLAN.md` rebuilt: 485 -> 776 lines, 70 table rows, 21 `##` sections.
- [x] No code changes (audit-only deliverable; `npm run build` / `npm run synth` not affected).
- [x] Memory infrastructure created: INDEX, TEMPLATE, skill, both global commands, AGENTS.md appended.

## Audit findings addressed (overview — detail in PHASES_PLAN)

- **High**: S1 Redis TLS · S2 Redis at-rest · S6/C3 S3 Gateway endpoint · R1 Redis Multi-AZ · C1 S3 lifecycle.
- **Medium**: S3 Cognito MFA · S4 GuardDuty/Security Hub/Access Analyzer · S5 secrets rotation · R2 DR/Backup · R3 Route 53 failover · C2 cost tags · C4 Budgets/Anomaly.
- **Low**: R4 service-quota alarms · P1 X-Ray · P2 Container/Lambda Insights · L1 NACLs (folded into Phase 7) · L2 egress SG (backlog only).

## Links / references

- `doc/PHASES_PLAN.md` — `## Audit Findings` section + Phases 10-14.
- `doc/PROJECT_OVERVIEW_SAA_C03.md` — baseline SAA-C03 + WA mapping.
- `docs/saa-c03/domains/domain{1..4}-*.md` — task statements used for mapping.
- `docs/saa-c03/pillars/{security,reliability,cost-optimization,performance-efficiency}-pillar.md` — BP codes used for mapping.

## Commit

pending
