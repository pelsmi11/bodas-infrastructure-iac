# 2026-10-08 — Phase 5 prep: backend task role + liveness health check

- **Type:** fix
- **Phase:** Phase 5 (gaps 1 and 2 of the Phase 5 review; gap 3 = secrets, pending)
- **Components:** stack | docs

## What changed
New `BackendTaskRole` construct (ECS task role, `s3:PutObject` + `s3:GetObject` on `uploads/*`, output `BackendTaskRoleArn`). Backend exposes a public `/actuator/health/liveness`; the Phase 5 target group must use it. Jest + `aws-cdk-lib/assertions` added to this repo.

## Why
- The plan gave the task role only Get/HeadObject, but the backend signs presigned **PUT** URLs; a presigned URL carries the signer's permissions → guests would get 403 on upload.
- `/actuator/health` returned 401 (not in `permitAll`) → ALB would mark every task unhealthy. It also aggregates DB/Redis, so a Neon blip would recycle all tasks.

## Files touched
- `lib/constructs/backend-task-role.ts`, `lib/bodas-infrastructure-iac-stack.ts`, `test/backend-task-role.test.ts`, `package.json`
- `doc/PHASES_PLAN.md` Phase 5 (task role, health check path), `AGENTS.md`
- Backend repo: `SecurityConfig`, `application.yml` (probes), `Dockerfile` HEALTHCHECK, tests

## Key decision
Explicit `PolicyStatement` instead of `bucket.grantPut()` (which adds tagging/legal-hold/abort actions). Liveness instead of full health for the ALB. Role created now (before ECS) so it is unit-tested and reused unchanged by `compute-backend.ts`.

## Verification
- [x] `npm test` (3 pass), `npm run build`, `npm run synth` (policy scoped to `bodas-fotos-storage-…/uploads/*`)
- [x] backend `./gradlew test jacocoTestCoverageVerification` (192 pass); liveness test fails without the `permitAll` rule
- [x] Docker `HEALTHCHECK` → `healthy`; liveness/readiness 200, aggregated `/actuator/health` 503 inside the container (no Redis) — exactly why the ALB must use liveness
- [ ] not deployed

## Open finding (gap 3)
`application.yml` pins `spring.cloud.aws.credentials.profile.name: ${AWS_PROFILE}`, forcing the profile credentials provider. In a container without `~/.aws` (Fargate) the app cannot fall back to the task role and fails at the `aws-parameterstore:` import. Must be moved to `application-dev.yml` (or removed) when fixing gap 3. Local Docker test only worked by mounting `~/.aws` with `AWS_PROFILE=bodas-dev`.

## Commit
see git log
