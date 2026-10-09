# 2026-10-05 — Phase 4 closed (RBAC + webhook secret in SSM on both ends)

- **Type:** fix
- **Phase:** Phase 4
- **Components:** security | docs

## What changed
Worker now reads `/bodas/backend/moderation-webhook` from SSM Parameter Store (was Secrets Manager, which was empty). Backend rejects a blank expected webhook secret. Websocket starter removed. Phase 4 marked done.

## Why
Review found the worker would fail every photo (secret not found → 3 retries → DLQ), and an unresolved backend secret (`""`) accepted an empty `X-Webhook-Secret` header.

## Files touched
- workers: `src/providers/ParameterStoreProvider.ts` (+ tests), `src/container.ts`, `template.yaml` (`WebhookParameterName`, `ssm:GetParameter`, `nodejs24.x`), `env.json`, `samconfig.toml` (gitignored), `package.json`
- backend: `WebhookController.java` (+ tests), `build.gradle`
- docs: root `AGENTS.md`, worker + backend `AGENTS.md`, `doc/PHASES_PLAN.md` Phase 4

## Key decision
Single source of truth = SSM standard SecureString with the AWS-managed `aws/ssm` key (free; no `kms:Decrypt` grant needed). Rejected: re-creating the Secrets Manager secret ($0.40/month, two copies to keep in sync).

## Verification
- [x] worker `pnpm test` (28 pass), `pnpm lint`, `pnpm build`, `sam validate --lint`
- [x] backend `./gradlew test jacocoTestCoverageVerification` (190 pass, coverage gate OK)
- [x] local E2E: `sam local invoke` → SSM → Rekognition → backend accepted secret (404 photo not in DB); missing/empty/wrong header → 401; `/admin` without token → 401

## Links / references
- `doc/PHASES_PLAN.md` Phase 4 closure note (Phase 5 IAM carry-over)

## Commit
pending
