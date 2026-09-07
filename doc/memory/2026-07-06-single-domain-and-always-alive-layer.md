# 2026-07-06 — Single-domain routing + always-alive layer (docs only)

- **Type:** decision
- **Phase:** Phase 6/7 (redesign) + new Phase 3
- **Components:** docs

## What changed

Two architecture decisions plus a renumbering, documented in `doc/PHASES_PLAN.md` and `doc/PROJECT_OVERVIEW_SAA_C03.md` (no code yet):

1. **Single domain:** `bodas.pelsmi.website` replaces the `app.` + `api.` subdomain split. One CloudFront distribution with two origins routed by path pattern (`/*` → S3/OAC, `/api/*` → ALB with `CachingDisabled` + `AllViewerExceptHostHeader`). One single-name ACM cert (no wildcard), one Route 53 Alias record, zero CORS. The ALB loses its public subdomain.
2. **Always-alive layer (new Phase 3, to be done before Phase 5):** Cognito User Pool and secrets become permanent across `cdk destroy` via the create/import pattern (`CREATE_COGNITO`, `CREATE_WEBHOOK_SECRET` flags + IDs in `.env`), and secrets migrate from Secrets Manager to SSM Parameter Store standard-tier SecureString.
3. **Phases renumbered into execution order** (same date). Old→new: 0→4, 3→5, 4→6, 5→7, 6→8, 7→9, 8→10, 9→11, 10→12, 11→13, 12→14, 13→15, 14→16, 15→3. Phases 1-2 unchanged. References in docs/commits before 2026-07-06 use the old numbers; this entry already uses the new ones.

## Why

- Single domain: AWS-documented pattern (CloudFront + ALB blog, Feb 2026); puts Shield Standard/WAF in front of the API too, API egress rides CloudFront pricing, and same-origin removes all CORS config.
- Always-alive: test users survive daily destroy cycles; verified pricing — Cognito 10,000 MAU always-free, SSM standard parameters $0 (vs Secrets Manager $0.40/secret/month). Follows AWS prescriptive guidance WKLD.03. Always-alive layer total: $0.50/month (hosted zone only).

## Files touched

- `doc/PHASES_PLAN.md` — Phase 6 rewritten (architecture decision + SSE decision), Phase 7 rewritten (single cert/Alias), Phase 5 (cert, DB param → SSM, SG prefix-list note), Phase 8 (`WebhookParameterArn`), Phase 15 (single health check), Phase 16 (S5 rotation via custom Lambda), new Phase 3 section, Status Overview row for Phase 3.
- `doc/PROJECT_OVERVIEW_SAA_C03.md` — §1, §2.1 diagram, §2.3, §3.1, §3.3, §3.4, §4.1, §5.2-5.4, §6.1-6.5, §7 cost tables, §8, §9 exam traps, §10 runbook, §11 open items.

## Key decision

- **SSE through CloudFront with client reconnection** (chosen) vs excluding the SSE route from CloudFront (rejected: reintroduces CORS for one endpoint) vs migrating to WebSocket (rejected: app-level rewrite, disproportionate at this scale). Tuning: `/api/*` behavior origin response completion timeout at max; Spring `SseEmitter` timeout slightly below it.
- **Parameter Store over Secrets Manager** (chosen, per WKLD.03) — trade-off: no native rotation; audit S5 becomes a custom EventBridge → Lambda job. Redis AUTH secret (Phase 13) stays in Secrets Manager for its native rotation.
- **Create/import over RemovalPolicy.RETAIN** for Cognito — RETAIN alone would produce a duplicate pool on the next deploy.

## Verification

- [x] `grep` — no stale `api.pelsmi`/`app.pelsmi` outside superseded-design explanations
- [x] Cost tables, diagrams, and runbook consistent across both docs
- [ ] `npm run build` / `synth` — n/a (docs only)

## Audit findings addressed (if any)

- S5 — rotation approach updated (custom Lambda over SSM parameter, documented in Phases 16 and 3).

## Links / references

- AWS blog: "Optimizing application performance: combining Amazon CloudFront with Application Load Balancers" (Feb 2026)
- AWS prescriptive guidance WKLD.03 (startup security baseline)
- Cognito pricing FAQ (10,000 MAU always-free); SSM pricing (standard parameters free)
- CloudFront origin response completion timeout (Developer Guide, Origin settings)

## Commit

pending
