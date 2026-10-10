# 2026-10-10 — Phase 5 implemented and verified (Fargate + ALB, ephemeral)

- **Type:** feature + deploy
- **Phase:** Phase 5
- **Components:** stack | cache | config | docs

## What changed
- New `ComputeBackend` construct: ECS cluster, Fargate service (1 task, private subnets, circuit breaker with rollback), public ALB on HTTP 80 with health check `/actuator/health/liveness`, log group `/ecs/bodas-backend` (1 week).
- Image built by `cdk deploy` via `ContainerImage.fromAsset("../bodas-backend-core")`.
- `Cache` now creates a single-node `CfnReplicationGroup` instead of `CfnCacheCluster`.
- Config: `CREATE_BACKEND_COMPUTE`, `DB_URL`, `DB_USERNAME`. Scripts `npm run up` / `npm run down`.

## Why
Run the backend in AWS for end-to-end validation, on demand, without paying for it between sessions.

## Files touched
- `lib/constructs/compute-backend.ts`, `lib/constructs/cache.ts`, `lib/config.ts`, `lib/bodas-infrastructure-iac-stack.ts`, `bin/bodas-infrastructure-iac.ts`
- `test/compute-backend.test.ts`, `test/cache.test.ts`
- `package.json`, `.env.example`, `README.MD`, `AGENTS.md`, `doc/PHASES_PLAN.md` (Phase 5 closed)

## Key decisions
- `fromAsset` over a dedicated ECR repo: one command, no bootstrap problem (service created before any image exists). Dedicated repo + immutable tags deferred to CI/CD (Phase 11).
- No ECS `secrets:`; the app imports `/bodas/backend/` from SSM through `BackendTaskRole`. The construct throws if `DB_URL` carries `user=`/`password=`.
- Replication group over cache cluster (see incident below). Same cost for one node.

## Incident: first deploy failed (empty REDIS_HOST)
`Fn::GetAtt <CacheCluster>.RedisEndpoint.Address/Port` resolved to **empty strings** although the cluster was `available` with a real endpoint. Spring failed with "Could not bind properties to RedisProperties" (empty port), ECS circuit breaker tripped after 3 failed tasks, CloudFormation rolled the whole stack back (~12 min). Everything before Redis worked on real Fargate (task role → SSM → Neon). Fix: `CfnReplicationGroup` + `attrPrimaryEndPointAddress/Port`; second deploy succeeded. Lesson: read ECS `stoppedReason` + CloudWatch logs **before** the rollback deletes the log group; two CDK CLIs cannot share `cdk.out` (a `cdk destroy` launched while `cdk deploy` was still waiting was rejected).

## Verification (second deploy, through the ALB DNS name)
- [x] `npm test` (18 pass), `npm run build`, `npm run synth` (compute on/off)
- [x] `/actuator/health/liveness` 200 `UP`; `/api/v1/events/x` 404 business error (Neon via SSM password + task role); `/api/v1/health/feed` → `redis: UP` (ElastiCache); webhook without secret 401; `/api/v1/admin/events` 401; `/actuator/env` 401
- [x] ECS: 1/1 running, rollout COMPLETED, 0 failed, `assignPublicIp: DISABLED`; target `healthy`; logs show profile `prod`, Parameter Store import, Flyway up to date
- [x] Spring boot time on 0.5 vCPU: 73 s → `healthCheckGracePeriod` raised to 180 s (not redeployed; covered by test)
- [x] `npm run down` — see "Teardown" below

## Teardown
`npm run down` completed (exit 0). Verified afterwards:
- [x] stack `BodasInfrastructureIacStack` no longer exists; 0 NAT gateways, 0 ElastiCache groups/clusters, 0 load balancers, 0 ECS clusters, 0 running EC2, 0 non-default VPCs, 0 Elastic IPs, log group `/ecs/bodas-backend` gone
- [x] persistent layer intact: `BodasIdentityStack` + pool `us-east-1_bnuHBviNs`, SSM `/bodas/backend/moderation-webhook` and `/bodas/backend/spring.datasource.password`, bucket `bodas-fotos-storage-872511901456`, hosted zone `aws.pelsmi11.website`

## Commit
see git log
