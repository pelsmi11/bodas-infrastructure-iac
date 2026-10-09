# 2026-10-09 — Phase 5 gap 3: default credential chain + DB password in SSM

- **Type:** fix
- **Phase:** Phase 5 (gap 3 of the Phase 5 review — last blocker before writing compute-backend.ts)
- **Components:** stack | docs

## What changed
- `BackendTaskRole` gains `ssm:GetParametersByPath` + `ssm:GetParameter` on `parameter/bodas/backend` and `parameter/bodas/backend/*` (new prop `parameterPath`).
- Backend no longer pins `spring.cloud.aws.credentials.profile.name: ${AWS_PROFILE}`; regression test asserts `DefaultCredentialsProvider`.
- DB password moved to SSM `/bodas/backend/spring.datasource.password` (SecureString, `aws/ssm`, created by CLI). Phase 5 task definition now has no `secrets:`; execution role needs no SSM.

## Why
- The pinned profile forced the profile credentials provider; on Fargate (no `~/.aws`) the app could never reach the task role and failed at the `aws-parameterstore:` import.
- Spring Cloud AWS reads the import path with `GetParametersByPath`, authorized against the path ARN itself (not `/*`).
- Neon: `DB_URL` carried `?user=neondb_owner&password=…`, which silently overrode `DB_USERNAME=pelsmi` — the app always ran as the Neon admin, so every table was owned by `neondb_owner`. Fixed in Neon (manual SQL): `pelsmi` got LOGIN + password, `CREATE` on `public`, ownership of all tables/enums, and default privileges for objects `neondb_owner` creates. `DB_URL` now has only host/db/`sslmode`.

## Files touched
- `lib/constructs/backend-task-role.ts`, `lib/bodas-infrastructure-iac-stack.ts`, `test/backend-task-role.test.ts`
- `doc/PHASES_PLAN.md` Phase 5 (task definition, env vars, DB parameter, post-deploy steps)
- Backend repo: `application.yml`, `BodasBackendCoreApplicationTests`, `.env.example`, `AGENTS.md`; root `AGENTS.md`

## Key decision
Secrets are read by the app (one mechanism: `aws-parameterstore:` import) instead of ECS `secrets:` injection. Rejected: `/bodas/backend/db` + `ecs.Secret.fromSsmParameter` (second mechanism, extra execution-role grants, password visible as env var in the container).

## Verification
- [x] `npm test` (6 pass), `npm run build`, `npm run synth` (SSM statement scoped to the path)
- [x] backend `./gradlew test jacocoTestCoverageVerification` (193 pass); credentials test fails with the profile block restored
- [x] Fargate simulation: container with no `~/.aws`, no `AWS_PROFILE`, no `DB_PASSWORD`, only env-var credentials → healthy, Flyway up to date, DB query OK, webhook without secret 401
- [x] local `bootRun` with `AWS_PROFILE=bodas-dev` still works; with a wrong `DB_PASSWORD` it still connects (SSM wins)
- [ ] not deployed

## Follow-ups
- Rotate the `neondb_owner` password (it lived in `.env`/`comandos.txt`).
- Flyway warns PostgreSQL 18.6 is newer than supported — upgrade Flyway eventually.

## Commit
see git log
