# Bodas Wedding Photo System — Implementation Phases Plan

> **Purpose:** Sequenced execution plan for provisioning the AWS infrastructure for the Bodas (Wedding Photo System with AI moderation) project using AWS CDK v2 (TypeScript).
>
> **Audience:** Self-study for the AWS SAA-C03 exam. Each phase maps to one or more Well-Architected pillars and to specific SAA-C03 exam domains.
>
> **Working mode:** Ephemeral infrastructure (deploy in the morning, destroy at night) to minimize cost. All phases default to `DEV_MODE=true` with `RemovalPolicy.DESTROY` and `autoDeleteObjects: true`.

---

## Conventions

- **Branch convention:** One feature branch per phase. Merge to `main` after `npm run build` and `npm run synth` pass.
- **Validation gate:** Every phase ends with `npm run build` (TypeScript check) and `npm run synth` (CDK template generation) succeeding.
- **Console.log summary:** The `bin/bodas-infrastructure-iac.ts` entry point prints a development summary of all relevant environment variables and AWS resource identifiers at synth time. This is intentional and requested by the project owner.
- **Flags pattern:** All optional hardening features are gated by `ENABLE_*` environment variables defaulting to `false` in dev. The same code base supports both dev (ephemeral) and prod (persistent) deployments.

---

## Status Overview

> Phases are numbered in **execution order** (renumbered 2026-07-06; old→new mapping: 0→4, 3→5, 4→6, 5→7, 6→8, 7→9, 8→10, 9→11, 10→12, 11→13, 12→14, 13→15, 14→16, 15→3 — references in docs/commits before that date use the old numbers). Status legend: `[x]` done · `[~]` in progress · `[ ]` pending.

### Core path (in execution order)

- [x] **Phase 1** — Refactor IaC into modular constructs — `bodas-infrastructure-iac` — Domain 1 (Resilient)
- [x] **Phase 2** — Networking hardening (SGs, NAT EIP) — `bodas-infrastructure-iac` — Domain 1 + 3 (Security)
- [x] **Phase 3** — Always-alive layer (Cognito create/import + secrets → SSM Parameter Store) — `bodas-infrastructure-iac` — Domain 1 (Security) + 4 (Cost) — deployed 2026-07-06; pool orphaned via `DELETE_SKIPPED` and imported by ID
- [x] **Phase 4** — Backend RBAC + SSM Parameter Store sync — `bodas-backend-core` (+ worker) — Domain 3 (Security) — closed 2026-10-05
- [x] **Phase 5** — Compute backend (ECS Fargate + ALB, image via CDK asset) — `bodas-infrastructure-iac` — Domain 1 + 2 (Compute) — deployed + verified + destroyed 2026-10-10
- [x] **Phase 6** — Frontend hosting (S3 + CloudFront two-origin + OAC) — `bodas-infrastructure-iac` — Domain 2 (Network) + 5 (Storage) — deployed + verified 2026-10-10 (persistent `BodasEdgeStack`)
- [x] **Phase 7** — DNS + ACM (Route 53 + two single-name certs) — `bodas-infrastructure-iac` — Domain 2 (Network) + 3 (Security) — deployed + verified 2026-10-10
- [x] **Phase 8** — Cross-stack outputs for workers SAM — `bodas-infrastructure-iac` + `bodas-workers-serverless` — Domain 4 (Cross-stack refs) — worker deployed + verified end to end 2026-10-10

### Optional hardening (after the core path)

- [ ] **Phase 9** — Security hardening (KMS, WAF, CloudTrail) — Domain 3 (Security)
- [ ] **Phase 10** — Reliability (CloudWatch alarms, DLQ monitoring) — Domain 1 (Reliability)
- [ ] **Phase 11** — CI/CD (4 GitHub Actions workflows) — all 4 repos — Domain 4 (Deployment) — postponed until production
- [ ] **Phase 12** — S3 Gateway Endpoint + Lifecycle + Cost Tags + Budgets — Domain 4 (Cost) + 1 (Security)
- [ ] **Phase 13** — ElastiCache Redis hardening (TLS + at-rest + AUTH + Multi-AZ) — Domain 1 + 2 (Security/Reliability)
- [ ] **Phase 14** — Identity hardening (Cognito MFA + password policy + admin group) — Domain 1 (Security)
- [ ] **Phase 15** — Disaster Recovery & Backup (RTO/RPO, AWS Backup, Route 53 health checks, quotas) — Domain 2 (Reliability)
- [ ] **Phase 16** — Observability & Detection (GuardDuty, Security Hub, Access Analyzer, X-Ray, Insights, rotation) — Domain 1 + 3 (Security/Performance)

---

## Phase 1 — Refactor IaC into Modular Constructs ✅

**Goal:** Transform the monolithic `lib/bodas-infrastructure-iac-stack.ts` into reusable, well-named constructs grouped by AWS service domain. This improves readability, enables selective re-use, and simplifies future per-feature refactors.

**Files created/modified:**

```
lib/
├── config.ts                                  (extended with DEV_MODE, appName)
├── bodas-infrastructure-iac-stack.ts          (slimmed to ~95 lines, orchestrates constructs)
├── constructs/
│   ├── networking.ts                          (VPC + 3 SGs + NAT EIP allocation)
│   ├── cache.ts                               (ElastiCache Redis)
│   ├── storage.ts                             (S3 photos bucket)
│   ├── security.ts                            (Secrets Manager webhook secret)
│   ├── identity.ts                            (Cognito User Pool + Client)
│   └── ssm-tunnel.ts                          (SSM tunnel host EC2, dev-only)
└── bin/bodas-infrastructure-iac.ts            (entry point with console.log summary)

.env.example                                   (added DEV_MODE=true)
.gitignore                                     (added odd/ to ignore Gemini docs)
```

**Key design decisions:**

1. **`Networking` construct owns the VPC and all SGs.** Other constructs accept the VPC and the SG they need as parameters. This decouples cache from networking implementation details.
2. **NAT EIP is created explicitly as a `CfnEIP` resource** and passed to `NatProvider.gateway({ eipAllocationIds })`. This gives us a stable `CfnOutput` (the `NatEipAllocationId`) needed for the Neon PostgreSQL whitelist.
3. **`RedisSecurityGroup` hardened:** Port 6379 is allowed **only from `FargateSecurityGroup`**, not from the entire VPC CIDR (defense in depth).
4. **`autoDeleteObjects: true`** is set on the S3 bucket when `DEV_MODE=true`, so `cdk destroy` cleans up the bucket contents (otherwise the bucket with `RETAIN` policy blocks stack deletion).

**SAA-C03 mapping:** Domain 1 (Design Resilient Architectures) — multi-AZ, NAT Gateway for outbound, private subnets for sensitive workloads.

---

## Phase 2 — Networking Hardening ✅

**Goal:** Replace overly permissive security group rules with least-privilege rules. Expose the NAT Gateway EIP as a stack output for Neon whitelist configuration.

**Changes (mostly within `networking.ts`):**

1. **`AlbSecurityGroup`:** Allows 443 (HTTPS) and 80 (HTTP redirect) from `0.0.0.0/0`.
2. **`FargateSecurityGroup`:** Allows 8080 **only from `AlbSecurityGroup`** (not from the entire VPC). The ALB SG reference is passed to `addIngressRule()`.
3. **`RedisSecurityGroup`:** Allows 6379 **only from `FargateSecurityGroup`**. Outbound disabled (`allowAllOutbound: false`) since Redis never initiates connections.
4. **NAT EIP allocation IDs** exported as `CfnOutput` array. Indexed `[0]` is the primary, `[n]` for additional NAT Gateways (when `VPC_NAT_GATEWAYS > 1`).

**Bug fixes during this phase:**
- Typo in env var `SSM_TUNEL_*` → `SSM_TUNNEL_*`.
- `VPC_AVAILABILITY_ZONES` is now truncated to `VPC_MAX_AZS` to prevent creating more subnets than intended (e.g., 4 AZs were being used when only 2 were configured).

**SAA-C03 mapping:** Domain 3 (Design Secure Architectures) — defense in depth, least-privilege security groups, public/private subnet separation, NAT Gateway for private subnet egress.

---

## Phase 3 — Always-Alive Layer: Cognito Create/Import + Secrets → SSM Parameter Store

> **Ordering note:** this phase must run **before Phase 5** — Phase 5's DB parameter design (`/bodas/backend/spring.datasource.password`) depends on the create/import pattern and the Parameter Store migration introduced here.

**Goal:** Extend the "bring-your-own" pattern already used by the photos bucket (`CREATE_PHOTOS_BUCKET=false` + import) to the remaining stateful resources: the **Cognito User Pool and App Client** (test users and the client ID survive the daily `cdk destroy`) and the **webhook secret** (stable value shared with the SAM worker). At the same time, migrate secrets from AWS Secrets Manager to **SSM Parameter Store standard-tier SecureString**, which is free. Resulting "always-alive" layer cost: **$0.50/month** (only the Route 53 hosted zone from Phase 7 — everything else is $0).

**Cost rationale (verified against AWS pricing docs):**

| Resource | Before | After |
|---|---|---|
| Cognito User Pool | $0 (but destroyed daily; test users lost) | $0 — always-free tier covers 10,000 MAU (Essentials plan); billing is per MAU, an idle pool costs nothing |
| Webhook secret | Secrets Manager: $0.40/secret/month + $0.05/10k API calls | SSM Parameter Store standard SecureString: **$0** (4 KB limit, AWS-managed KMS key included) |
| DB password (Phase 5) | Secrets Manager: $0.40/secret/month | SSM Parameter Store standard SecureString: **$0** |

This follows AWS prescriptive guidance **WKLD.03** ("Use ephemeral secrets or a secrets-management service"): *"a cost effective starting point is to use Parameter Store with an AWS managed KMS key for frequently accessed secrets and use Secrets Manager for secrets that benefit from automated rotation."* Neither the webhook token nor the Neon password uses automated rotation today (S5 is a Phase 16 optional item).

**Why `RemovalPolicy.RETAIN` alone is not enough for Cognito:** RETAIN must be applied to both the pool and App Client. It preserves them on `cdk destroy`, while the create/import pattern prevents the next `cdk deploy` from creating duplicate Cognito resources. Importing both stable IDs is the correct fix, exactly as `CREATE_PHOTOS_BUCKET=false` does for the bucket.

**Changes:**

1. **Rewrite `lib/constructs/identity.ts`** — create/import pattern:
   - New props: `createUserPool: boolean`, `createUserPoolClient: boolean`, `userPoolId?: string`, `userPoolClientId?: string`. Pool and client creation/import are independent so an existing pool can receive a new retained App Client without being replaced.
   - Public property types switch from concrete `cognito.UserPool`/`cognito.UserPoolClient` to the interfaces `cognito.IUserPool`/`cognito.IUserPoolClient` (both paths satisfy them; the stack only reads IDs and the issuer URI).
   - Create path: `new cognito.UserPool` + `addClient`; the configured removal policy is applied to both resources.
   - Import path: `cognito.UserPool.fromUserPoolId(this, "BodasUserPool", userPoolId)` + `cognito.UserPoolClient.fromUserPoolClientId(this, "BodasAppClient", userPoolClientId)`.
   - `issuerUri` is derived from region + pool ID, so it works identically in both paths.

2. **Rewrite `lib/constructs/security.ts`** — Secrets Manager → Parameter Store, **CLI-first (decision taken at implementation)**:
   - CDK **never creates** the parameter. CloudFormation cannot create SecureString parameters at all, and a String-placeholder-then-upgrade dance causes type drift. The parameter is created once by CLI (needed anyway to set the real value) and the construct only references it: `ssm.StringParameter.fromSecureStringParameterAttributes(this, "ModerationWebhookParameter", { parameterName })`.
   - Consequence: **no `CREATE_WEBHOOK_SECRET` flag exists** — there is nothing to create or orphan. The reference is lazy (it only builds an ARN), so deploy order vs `put-parameter` is irrelevant.
   - Exposes `webhookParameter` (`IStringParameter`), `parameterName`, `parameterArn` — the ARN is what Phase 5 uses for `grantRead` on the Fargate task role and the task-definition `secrets:` field.
   - Same CLI-first pattern applies to the Phase 5 DB parameter `/bodas/backend/spring.datasource.password`.
   - Naming: SSM parameter names use the leading-slash path convention (`/bodas/backend/...`), replacing the Secrets Manager `bodas/backend/...` names.

3. **`lib/config.ts`** — new fields: `createCognito`, `createCognitoClient`, `cognitoUserPoolId`, `cognitoUserPoolClientId`, and `webhookParameterName` (replacing the three `moderationWebhookSecret*` fields). Validation requires each ID only when its corresponding CREATE flag is false. **`userPoolRemovalPolicy` defaults to `RETAIN` and is shared by the pool and App Client** — switching either resource to import mode removes it from the template without deleting it (env override `COGNITO_USER_POOL_REMOVAL_POLICY=DESTROY` remains for deliberate teardown).

4. **`.env.example`** — new block documenting the two-deploy flow (see runbook below).

5. **`bin/bodas-infrastructure-iac.ts`** — console.log summary shows `(CREATE)` or `(IMPORT)` next to the Cognito and parameter lines.

**New env vars in `config.ts`:**

```typescript
createCognito:              true   // first deploy: true; after copying IDs: false
createCognitoClient:        true   // can stay true while importing an existing pool
cognitoUserPoolId:          ""     // required when createCognito=false
cognitoUserPoolClientId:    ""     // required when createCognitoClient=false
webhookParameterName:       "/bodas/backend/moderation-webhook"  // referenced, never created by CDK
```

**Bootstrap runbook (one-time):**

```bash
# 1. Create the webhook parameter by CLI (before or after the first deploy —
#    the CDK reference is lazy, order is irrelevant)
aws ssm put-parameter --name /bodas/backend/moderation-webhook \
  --value "$(openssl rand -base64 32)" --type SecureString --profile bodas-dev

# 2. First-ever deploy — creates pool and client (both RemovalPolicy.RETAIN)
npx cdk deploy   # CREATE_COGNITO=true, CREATE_COGNITO_CLIENT=true

# 3. Copy CfnOutputs into .env and flip the flag:
#    CognitoUserPoolId       → COGNITO_USER_POOL_ID
#    CognitoUserPoolClientId → COGNITO_USER_POOL_CLIENT_ID
#    CREATE_COGNITO=false
#    CREATE_COGNITO_CLIENT=false

# 4. Second deploy — CloudFormation orphans the pool and client (RETAIN) and
#    the stack switches to importing them by ID. From now on, deploy/destroy
#    cycles never touch Cognito or the parameter.
npx cdk deploy && npx cdk destroy   # users, App Client ID, and secrets survive
```

If the User Pool already exists but the App Client is missing, use
`CREATE_COGNITO=false`, set `COGNITO_USER_POOL_ID`, and use
`CREATE_COGNITO_CLIENT=true`. Deploy once to create only the retained client,
copy `CognitoUserPoolClientId`, then set `CREATE_COGNITO_CLIENT=false`.

**Backend/worker impact (documented, separate repos):**

- `bodas-backend-core` (Spring Boot): read the webhook secret from SSM instead of Secrets Manager — Spring Cloud AWS supports both (`spring-cloud-aws-starter-parameter-store`). The Fargate task definition `secrets:` field accepts SSM parameter ARNs natively, so env-var injection at container start is unchanged.
- `bodas-workers-serverless` (Lambda): swap `secretsmanager:GetSecretValue` for `ssm:GetParameter` (`WithDecryption: true`) in the IAM policy and the `SecretsProvider` code.

**New CfnOutputs:**

- `CognitoUserPoolId`, `CognitoUserPoolClientId` — already exist; now also serve as the values to paste into `.env` for import mode.
- `WebhookParameterName`, `WebhookParameterArn` — replace the old `WebhookSecretArn` (Phase 8's SAM cross-reference must be updated accordingly).

**Trade-off (accepted):** Parameter Store has no native rotation (`RotationSchedule`). Audit finding S5 (Phase 16) becomes a custom EventBridge Scheduler → Lambda rotation instead of Secrets Manager native rotation. Parameter Store standard also lacks cross-account sharing and parameter policies — none of which this project needs.

**Validation gate:** `npm run build` + `npm run synth`. Manual: deploy → destroy → deploy with import flags and verify (a) the same User Pool ID is reported, (b) test users still exist, (c) `aws ssm get-parameter --with-decryption` returns the same webhook value.

**SAA-C03 mapping:**

- **Domain 1 (Secure):** Secure storage of secrets (SEC02-BP03) at the right service tier; least-privilege reads (`ssm:GetParameter` scoped to the two parameters).
- **Domain 4 (Cost-Optimized):** Choosing the cost-effective managed service for the requirement (COST05); eliminating fixed monthly costs for a hobby-scale workload.
- **Exam trap:** "Secrets Manager vs Parameter Store" — Secrets Manager is the right answer when the question mentions **automatic rotation, RDS/Redshift/DocumentDB native integration, or cross-account secret sharing**. For static configuration and secrets without rotation, Parameter Store standard SecureString is free and sufficient — which is exactly this project's case (per WKLD.03).
- **Exam trap #2:** CloudFormation/CDK **cannot create SecureString parameters** (`AWS::SSM::Parameter` supports `String` and `StringList` only); SecureString values must be set via API/CLI or a custom resource. This is why the runbook sets values post-deploy.


---

## Phase 4 — Backend RBAC + SSM Parameter Store Sync (parallel, in `bodas-backend-core`) ✅

> **Closed 2026-10-05.** As implemented (differs slightly from the original design below):
> - RBAC is a URL rule (`/api/v1/admin/**` → `hasRole("ADMIN")`) fed by `web/auth/CognitoJwtAuthenticationConverter` (`cognito:groups` `ADMIN` → `ROLE_ADMIN`), not per-method `@PreAuthorize`. Cognito groups are `ADMIN` and `GUEST` (uppercase) in pool `us-east-1_bnuHBviNs`.
> - Backend imports the secret with `spring.config.import: aws-parameterstore:/bodas/backend/` (key `moderation-webhook`); `WebhookController.secureEquals` rejects a null/blank expected secret.
> - The SAM worker was migrated off Secrets Manager (which held no secret) to the same SSM SecureString (`PARAMETER_NAME`, `ssm:GetParameter`), and its runtime bumped to `nodejs24.x`.
> - `spring-boot-starter-websocket` removed.
> - Verified end-to-end locally: `sam local invoke` → SSM → Rekognition → backend webhook accepted the secret (404 only because the test photo is not in the DB); empty/wrong/missing header → 401.
> - **Phase 5 carry-over:** the Fargate task role needs `ssm:GetParametersByPath` (and `ssm:GetParameter`) on `arn:aws:ssm:<region>:<account>:parameter/bodas/backend*` because the Spring Cloud AWS import reads by path.


**Goal:** Close two Well-Architected Security gaps in the Spring Boot backend:
1. Implement real role-based access control on `/api/v1/admin/**` endpoints.
2. Stop reading the webhook secret from a plain environment variable; read it from SSM Parameter Store at runtime (SecureString `/bodas/backend/moderation-webhook`, see Phase 3) so both ends (Lambda and Spring Boot) verify against the same source of truth.

**Files to modify in `bodas-backend-core`:**

| File | Change |
|---|---|
| `web/config/SecurityConfig.java` | Add `JwtAuthenticationConverter` mapping `cognito:groups` claim to `ROLE_ADMIN`. Add `@EnableMethodSecurity`. |
| `web/controller/admin/AdminEventController.java` | Add `@PreAuthorize("hasRole('ADMIN')")` on every method. |
| `web/controller/admin/AdminPhotoController.java` | Same as above. |
| `web/controller/admin/AdminUserController.java` | Same as above. |
| `web/config/SecretsManagerConfig.java` (new) | Bean that reads the SSM SecureString `/bodas/backend/moderation-webhook` at startup (or lazily) and exposes the value (see Phase 3; class name kept for continuity or renamed to `ParameterStoreConfig`). |
| `web/controller/WebhookController.java` | Replace `@Value("${app.webhook.secret}")` with injection of the new bean. |
| `application.yml` | Remove `app.webhook.secret: ${WEBHOOK_SECRET}`. Add `app.secrets.moderation-name: ${MODERATION_SECRET_NAME}` (already present). |
| `build.gradle` | Remove `spring-boot-starter-websocket` (vestigial; SSE is used). |
| `.env.example` | Mark `WEBHOOK_SECRET` as deprecated. |

**Cognito setup prerequisite:** Create a Cognito User Pool group named `admin`. Users added to this group will be granted admin access. This can be done either manually in the AWS Console or by extending the `Identity` construct in `bodas-infrastructure-iac` (out of scope for this phase).

**Validation:** `./gradlew test` (26 existing tests must still pass). Add new tests for the RBAC enforcement (deny non-admin access to admin endpoints).

**SAA-C03 mapping:** Domain 3 (Security) — principle of least privilege, centralized secrets management, IAM-driven authorization (Cognito groups as claims).

---

## Phase 5 — Compute Backend (ECR + ECS Fargate + ALB) ✅

> **Closed 2026-10-10.** Implemented in `lib/constructs/compute-backend.ts` (+ `backend-task-role.ts`), verified with a real deploy and destroyed (ephemeral). Deviations from the design below:
> - **Image:** `ContainerImage.fromAsset("../bodas-backend-core")` — `cdk deploy` builds and pushes to the CDK bootstrap ECR repo. No dedicated ECR repo / immutable tags / manual push (revisit with CI/CD, Phase 11).
> - **No Container Insights** (cost; Phase 10). No autoscaling flags, no `ENABLE_HTTPS` flag: listener is HTTP 80 only until Phases 6–7.
> - **Flag `CREATE_BACKEND_COMPUTE`** (default true): `false` brings up only VPC/Redis/tunnel.
> - **Redis is now a single-node `AWS::ElastiCache::ReplicationGroup`**: CloudFormation returned an empty `RedisEndpoint.Address` for the standalone `CacheCluster`, so the first deploy failed (empty `REDIS_HOST`) and the circuit breaker rolled the stack back. `PrimaryEndPoint.*` resolves correctly.
> - `healthCheckGracePeriod` 180 s: Spring needs ~73 s to boot on 0.5 vCPU.
> - Ephemeral workflow: `npm run up` / `npm run down` (stack name pinned). ~12–15 min up, ~10 min down, ~$0.11/h while up.

**Goal:** Deploy the Spring Boot backend to ECS Fargate behind an Application Load Balancer, replacing local Docker Compose (Redis only) for end-to-end testing of the photo upload flow.

**New construct:** `lib/constructs/compute-backend.ts`

**AWS resources to create:**

```
ECR Repository "bodas-backend-core"
  ├─ imageTagMutability: IMMUTABLE
  ├─ imageScanOnPush: true
  └─ lifecycle policy: keep last 10 images, expire untagged after 7 days

ECS Cluster "bodas-cluster"
  └─ containerInsights: ENABLED

Fargate Task Definition "bodas-backend-task"
  ├─ CPU: 512 (0.5 vCPU), Memory: 1024 MB
  ├─ Execution role: ECR pull + CloudWatch Logs write only (no secrets are injected by ECS)
  ├─ Task role: ALREADY CREATED as `BackendTaskRole` (`lib/constructs/backend-task-role.ts`, output `BackendTaskRoleArn`):
  │   • s3:PutObject + s3:GetObject on `<photos bucket>/uploads/*` — PutObject is required because
  │     presigned PUT URLs carry the signer's permissions; GetObject also covers HeadObject
  │   • ssm:GetParametersByPath + ssm:GetParameter on `parameter/bodas/backend` and `parameter/bodas/backend/*`
  │     — the backend imports the whole path itself (`aws-parameterstore:/bodas/backend/`); no kms:Decrypt (aws/ssm key)
  ├─ Container "spring-boot"
  │   ├─ image: <ECR placeholder URI>
  │   ├─ port: 8080
  │   ├─ environment variables (plaintext, none secret):
  │   │   SPRING_PROFILES_ACTIVE=prod, AWS_REGION
  │   │   DB_URL (host/db/sslmode only — never user=/password=), DB_USERNAME=pelsmi
  │   │   S3_BUCKET_NAME, COGNITO_ISSUER_URI, COGNITO_APP_CLIENT_ID
  │   │   REDIS_HOST, REDIS_PORT, WEBHOOK_PARAMETER_PATH=/bodas/backend/, APP_CORS_ALLOWED_ORIGINS
  │   ├─ secrets: NONE. Webhook secret and DB password are read at startup from SSM by the app via the task role.
  │   │   Do NOT set AWS_PROFILE, DB_PASSWORD, WEBHOOK_SECRET.
  │   └─ logging: awslogs → /ecs/bodas-backend

Application Load Balancer "bodas-alb"
  ├─ subnets: public
  ├─ SG: AlbSecurityGroup
  ├─ Listener 80 (always):
  │   └─ if !ENABLE_HTTPS: forward to Target Group
  │   └─ if ENABLE_HTTPS: redirect 301 → HTTPS
  ├─ Listener 443 (only if ENABLE_HTTPS):
  │   ├─ certificates: ACM bodas.aws.pelsmi11.website (from Phase 7, shared with CloudFront — see Phase 6 "Architecture decision: single domain")
  │   └─ forward to Target Group
  └─ Target Group "bodas-backend-tg"
      ├─ port 8080, HTTP
      ├─ health check: /actuator/health/liveness, expected 200, interval 30s (public, independent of DB/Redis — never /actuator/health, which would recycle every task on a Neon/Redis blip)
      └─ deregistration delay: 30s

ECS Service "bodas-backend-service"
  ├─ launchType: FARGATE
  ├─ SG: FargateSecurityGroup
  ├─ assignPublicIp: DISABLED (egress via NAT)
  ├─ desiredCount: 1
  ├─ loadBalancers: [{ tg, containerName: spring-boot, containerPort: 8080 }]
  └─ autoscaling (only if ENABLE_AUTOSCALING):
      ├─ min: 1, max: 4
      └─ target: ECSServiceAverageCPUUtilization ≈ 70%
```

**New env vars in `config.ts`:**

```typescript
ecrRepoName:                "bodas-backend-core"
ecsClusterName:             "bodas-cluster"
ecsServiceName:             "bodas-backend-service"
taskCpu:                    512
taskMemory:                 1024
containerPort:              8080
enableHttps:                false  // dev: HTTP only
enableAutoscaling:          false  // dev: desiredCount=1 only
minCapacity:                1
maxCapacity:                1
apiDomainName:              "bodas.aws.pelsmi11.website"  // shared with the frontend; the ALB has no public subdomain of its own — see Phase 6 architecture decision
dbUrl:                      "jdbc:postgresql://<neon-pooler-host>/aws-bodas?sslmode=require"
dbUsername:                 "pelsmi"
```

**Credentials and secrets (gap 3, resolved 2026-10-09):** the backend no longer pins `spring.cloud.aws.credentials.profile.name`, so the SDK default chain reaches the ECS task role. Secrets live under `/bodas/backend/` (both SecureString, `aws/ssm`): `moderation-webhook` and `spring.datasource.password` (password of Neon role `pelsmi`, created manually with `aws ssm put-parameter`). Verified with a container that had no `~/.aws`, no `AWS_PROFILE` and no `DB_PASSWORD`. Neon: if an IP allowlist is enabled, add the NAT Elastic IP (`NatEipAllocationId` output).

**DB password parameter:** `/bodas/backend/spring.datasource.password` already exists (created by CLI, not by CDK — CloudFormation cannot create SecureStrings). No `security.ts` change needed.

**New CfnOutputs:**

- `EcrRepositoryUri` — for the backend CI to push Docker images.
- `AlbDnsName` — used as the CloudFront custom origin in Phase 6 (the ALB is not given its own public DNS record — see Phase 6 architecture decision).
- `EcsClusterName`, `EcsServiceName` — for `aws ecs update-service` in CI.

**Note (single-domain routing):** once Phase 6 puts CloudFront in front of this ALB, tighten `AlbSecurityGroup` ingress on 443/80 from `0.0.0.0/0` down to the [CloudFront managed prefix list](https://docs.aws.amazon.com/AmazonCloudFront/latest/DeveloperGuide/managing-network-access-to-content.html#restrict-server-access) (`com.amazonaws.global.cloudfront.origin-facing`), so the ALB is only reachable through the edge, not directly. Backlog item, not blocking Phase 5.

**Manual post-deploy steps (documented in console.log):**

```bash
# 1. DB password: already in SSM (/bodas/backend/spring.datasource.password).
#    To rotate: reset the pelsmi password in Neon, then put-parameter --overwrite
#    on that name and force a new ECS deployment (step 3).

# 2. Build and push the Docker image
docker build -t bodas-backend-core .
docker tag bodas-backend-core:latest <EcrRepositoryUri>:latest
aws ecr get-login-password --profile bodas-dev | docker login --username AWS --password-stdin <EcrRepositoryUri>
docker push <EcrRepositoryUri>:latest

# 3. Force ECS to deploy the new task
aws ecs update-service \
  --cluster bodas-cluster \
  --service bodas-backend-service \
  --force-new-deployment \
  --profile bodas-dev
```

**SAA-C03 mapping:**
- **Domain 1 (Reliability):** Multi-AZ ALB, health checks, container auto-recovery.
- **Domain 2 (Performance):** Fargate removes server management; right-sized tasks (0.5 vCPU / 1 GB).
- **Domain 3 (Security):** Secrets from SSM Parameter Store SecureString (not plaintext env vars — see Phase 3), task role with least-privilege S3 access, private subnet placement, no public IP assignment.
- **Domain 4 (Deployment):** Immutable ECR image tags, container image scanning on push.

---

## Phase 6 — Frontend Hosting (S3 + CloudFront + OAC) + API Path Routing ✅

> **Closed 2026-10-10**, implemented together with Phase 7 in `lib/bodas-edge-stack.ts`. As built (differs from the design below):
> - **Persistent stack, not flag-gated.** `BodasEdgeStack` (termination-protected) holds the frontend bucket, the distribution, both ACM certificates and the site alias. It costs ~$0 idle, so it stays up while `BodasInfrastructureIacStack` is created/destroyed per session. No `ENABLE_CLOUDFRONT` flag. Deploy with `npm run edge:deploy`.
> - **SPA fallback = CloudFront Function** (`lib/edge/spa-fallback.js`, viewer-request, default behavior only). The `customErrorResponses` in the design below were NOT used: they apply to every behavior and would turn backend 403/404 responses under `/api/*` into `index.html` with status 200.
> - **API origin = stable DNS name** `origin.aws.pelsmi11.website` (alias to the ALB, owned by the ephemeral stack and recreated on every `npm run up`), `OriginProtocolPolicy: https-only`, `readTimeout` 60 s. `responseCompletionTimeout` left unset: a 5.5-minute SSE stream through CloudFront stayed open with 25 s keepalives.
> - **Origin protection (option B):** ALB security group has a single ingress rule (443 from the CloudFront managed prefix list `pl-3b927c52`; it weighs ~55 of the 60 rules per group), HTTPS listener with the `origin.…` certificate, default action 403, and a listener rule that forwards only when CloudFront's `X-Origin-Verify` shared-secret header is present. No HTTP listener.
> - `ResponseHeadersPolicy.SECURITY_HEADERS` on the default behavior. No WAF (Phase 9).
> - Frontend is published by `bodas-frontend` (`pnpm deploy:prod`), not by CDK: hashed `assets/*` immutable for a year, everything else `no-cache`, plus an invalidation of `/index.html`.
> - Photos bucket CORS (imported bucket, managed by CLI) now allows `https://bodas.aws.pelsmi11.website`.
> - With the backend down the site loads and `/api/*` returns 502.

**Goal:** Host the React SPA on S3, served via CloudFront with Origin Access Control (OAC) for secure private S3 access. Support SPA fallback (all unknown paths return `index.html`). CloudFront also fronts the Phase 5 ALB as a second origin, so the whole app (frontend + API) is served from **one domain** (see architecture decision below).

**New construct:** `lib/constructs/frontend-hosting.ts`

### Architecture decision: single domain (`bodas.aws.pelsmi11.website`), not `app.` / `api.` subdomains

The original design (this doc, earlier draft) split the frontend and API onto two subdomains (`app.pelsmi.website` for CloudFront, `api.pelsmi.website` directly on the ALB). That was revisited and replaced by **one CloudFront distribution with two origins**, routed by path pattern:

| Path pattern | Origin | Notes |
|---|---|---|
| `/api/*` | ALB (custom origin, from Phase 5) | `CachingDisabled` managed cache policy; origin request policy `AllViewerExceptHostHeader` so the `Authorization` header (Cognito JWT), cookies, and query strings reach the backend unmodified. `allowedMethods: ALLOW_ALL` (GET/HEAD/OPTIONS/PUT/POST/PATCH/DELETE) since this is a REST API, not static content. |
| `/*` (default) | S3 bucket (with OAC) | unchanged from the original design: `CachingOptimized`, GET/HEAD only. |

**Why this over the two-subdomain split** (this is the pattern AWS documents for combining CloudFront with an ALB — see "Optimizing application performance: the strategic benefits of combining Amazon CloudFront with Application Load Balancers", AWS Networking & Content Delivery blog):

- **Security:** CloudFront (Shield Standard + optional WAF, Phase 9) sits in front of the API too, not just the frontend. The ALB is no longer meant to be reached directly (see the SG-tightening note added to Phase 5).
- **Cost:** API egress also benefits from CloudFront's tiered/flat-rate pricing instead of paying ALB data-transfer-out directly.
- **Simplicity:** one hostname, one ACM certificate (no wildcard needed — a single name is enough), one Route 53 Alias record (Phase 7), and **zero CORS configuration** between frontend and API since they're the same origin.

**Exam trap avoided:** don't confuse this with "CloudFront in front of an API is always wrong because APIs aren't cacheable" — the fix is `CachingDisabled` on that specific behavior, not avoiding CloudFront altogether.

### Decision: SSE (real-time photo wall) rides through CloudFront, with client-side reconnection

The backend's real-time endpoint (SSE + Redis Pub/Sub fan-out, see Phase 4's note on `spring-boot-starter-websocket` being vestigial — SSE is the chosen mechanism, not WebSocket) falls under the `/api/*` behavior above. CloudFront enforces an **origin response completion timeout** — a hard cap on how long a single response can stay open, regardless of other timeout settings — which conflicts with an SSE stream that's meant to stay open indefinitely.

**Decision (evaluated 3 options — chosen: Option 1):**

1. **✅ Chosen — let it ride through CloudFront, reconnect like production SSE consumers do (Twitter/GitHub pattern).** `EventSource` reconnects automatically (built into the browser spec, honors `retry:` and `Last-Event-ID`), and a Redis Pub/Sub re-subscription is cheap and stateless. At this project's scale (one wedding event, a few hours, dozens/hundreds of guests) periodic reconnects are imperceptible in cost and UX. This is the option that is simultaneously the **cheapest** (zero new resources, zero backend rework) and the one that best fits Well-Architected (it's the AWS-documented way large SSE-behind-CDN deployments work, not a workaround).
2. **Rejected — exclude `/api/events/*` (or similar) from CloudFront with its own direct-to-ALB DNS record.** Would reintroduce CORS for just that one endpoint and defeats the point of unifying the domain, for a problem that doesn't materialize at this project's scale.
3. **Rejected — migrate SSE to WebSocket.** Removes the timeout problem, but is an application-level rewrite of the backend (not an infrastructure change), disproportionate effort for a hobby-scale, short-lived-event workload. Reconsider only if the project evolves into a multi-tenant product with many concurrent long-lived connections.

**Required tuning when Phase 5's `compute-backend.ts` origin is wired into the `/api/*` behavior:**
- Set the `/api/*` behavior's **origin response completion timeout** to its maximum allowed value.
- On the Spring Boot side, configure the `SseEmitter` timeout to a value **slightly below** that CloudFront cap, so the backend closes the stream gracefully (client reconnects immediately) instead of CloudFront cutting the connection abruptly.

**AWS resources:**

```
S3 Bucket "bodas-frontend-<account>"
  ├─ blockPublicAccess: BLOCK_ALL
  ├─ enforceSSL: true
  ├─ removalPolicy: DESTROY (dev) / RETAIN (prod)
  ├─ autoDeleteObjects: true (dev only)
  └─ No website hosting (CloudFront serves via OAC)

Origin Access Control "BodasFrontendOAC"
  ├─ originAccessControlOriginType: S3
  └─ signing: sigv4, always

CloudFront Distribution (only if ENABLE_CLOUDFRONT)
  ├─ origin 1: S3 bucket (with OAC)
  ├─ origin 2: ALB DNS name (custom origin, from Phase 5's `AlbDnsName` output)
  ├─ defaultBehavior (path "/*" → origin 1):
  │   ├─ viewerProtocolPolicy: REDIRECT_TO_HTTPS
  │   ├─ allowedMethods: [GET, HEAD]
  │   └─ cachePolicy: CachingOptimized (managed)
  ├─ additionalBehavior (path "/api/*" → origin 2):
  │   ├─ viewerProtocolPolicy: REDIRECT_TO_HTTPS
  │   ├─ allowedMethods: ALLOW_ALL
  │   ├─ cachePolicy: CachingDisabled (managed)
  │   ├─ originRequestPolicy: AllViewerExceptHostHeader (managed)
  │   └─ originResponseCompletionTimeout: max allowed value (SSE — see decision above)
  ├─ customErrorResponses:
  │   ├─ 404 → /index.html (200)
  │   └─ 403 → /index.html (200)
  ├─ defaultRootObject: index.html
  ├─ viewerCertificate: ACM bodas.aws.pelsmi11.website (us-east-1, from Phase 7)
  ├─ alternateDomainNames: [bodas.aws.pelsmi11.website] (if ENABLE_HTTPS)
  ├─ webAclId: WAF ACL (if Phase 9 active)
  ├─ priceClass: PRICE_CLASS_100 (NA + EU only, cheaper)
  └─ removalPolicy: DESTROY (dev)
```

**New env vars in `config.ts`:**

```typescript
frontendBucketName:         "bodas-frontend-<account>"
domainName:                 "bodas.aws.pelsmi11.website"  // shared by frontend and API — see architecture decision
apiPathPattern:             "/api/*"
enableCloudFront:           false  // dev: skip CloudFront, use S3 directly (and hit the ALB's own DNS for the API)
```

**Dev mode (ENABLE_CLOUDFRONT=false):** Only the S3 bucket is created. The frontend can be served locally with `python -m http.server` from the `dist/` folder, or the bucket can be configured for temporary website hosting. The API is called directly on the ALB's DNS name (no path routing) until this phase is enabled.

**New CfnOutputs:**

- `FrontendBucketName` — for `aws s3 sync dist/ s3://...`
- `CloudFrontDistributionId` — for cache invalidation
- `CloudFrontDomainName` — for Route 53 Alias record in Phase 7 (single Alias now, not two)

**SAA-C03 mapping:**
- **Domain 2 (Network):** CloudFront as global CDN, edge caching, multi-origin path-based routing.
- **Domain 3 (Security):** OAC prevents direct S3 access, HTTPS redirect, signed requests, CloudFront as the single public entry point in front of both the frontend and the API.
- **Domain 5 (Storage):** S3 for static assets, lifecycle managed by CloudFront cache, no public access.
- **Cost optimization:** PRICE_CLASS_100 reduces edge location count; routing API traffic through CloudFront also benefits from its data-transfer pricing instead of paying ALB egress directly.
- **Exam trap:** CloudFront's origin response completion timeout is a hard cap independent of other timeout settings — relevant for any long-lived response (SSE, chunked downloads), not just this project's real-time wall.

---

## Phase 7 — DNS + ACM (Route 53 + Single-Name Certificate) ✅

> **Closed 2026-10-10** (see the Phase 6 closure note; same stack). As built:
> - Hosted zone `aws.pelsmi11.website` imported with `HostedZone.fromHostedZoneAttributes` in both stacks; never created or deleted. No nameserver change (Cloudflare already delegates the subdomain).
> - **Two** DNS-validated certificates in us-east-1, both in the persistent stack so validation happens once: `bodas.aws.pelsmi11.website` (CloudFront) and `origin.aws.pelsmi11.website` (ALB; exported as `BodasEdgeStack:OriginCertificateArn`).
> - Records: A + AAAA alias `bodas.…` → CloudFront (persistent); A alias `origin.…` → ALB (ephemeral).
> - Zone SOA `minimum` lowered from 86400 to 60 by CLI: resolvers negative-cache the missing `origin.…` name while the backend is down, and the old value delayed recovery after `npm run up` by up to 15 minutes.
> - No `enableDns` / `enableHttps` flags.


**Goal:** Import the existing public hosted zone `aws.pelsmi11.website` and request a TLS certificate for `bodas.aws.pelsmi11.website`, then create a single Alias record pointing that hostname to the Phase 6 CloudFront distribution (which fronts both the frontend at `/` and, via `/api/*`, the ALB). This phase "activates" the HTTPS flags in Phases 5 and 6.

**DNS ownership (decided 2026-10-05):** the root domain `pelsmi11.website` stays on Cloudflare. Cloudflare delegates the subdomain `aws.pelsmi11.website` (NS records) to a Route 53 hosted zone that already exists (`Z067826628UTVN6I1J91K`, created manually, verified resolving via public DNS). CDK must **import** this zone (`HostedZone.fromHostedZoneAttributes`), never create or delete it, and the parent nameservers are never changed. The zone is part of the always-alive layer ($0.50/month).

**New construct:** `lib/constructs/dns-certificates.ts`

**AWS resources:**

```
Route 53 Hosted Zone "aws.pelsmi11.website"   (IMPORTED, not created)
  └─ HostedZone.fromHostedZoneAttributes({ hostedZoneId, zoneName })

ACM Certificate "bodas-aws-pelsmi11-website"
  ├─ domainName: bodas.aws.pelsmi11.website     // single name — no wildcard needed (single-domain routing, see Phase 6)
  ├─ validation: DNS (CDK creates the validation CNAME in the imported zone)
  ├─ region: us-east-1 (required for CloudFront)
  └─ removalPolicy: DESTROY (dev)

A Record Alias "bodas.aws.pelsmi11.website"
  └─ target: CloudFront distribution (from Phase 6 — `/` → S3 SPA, `/api/*` → ALB)
```

**New env vars in `config.ts`:**

```typescript
hostedZoneName:             "aws.pelsmi11.website"
hostedZoneId:               "Z067826628UTVN6I1J91K"
appSubdomain:               "bodas"           // -> bodas.aws.pelsmi11.website, shared by frontend and API (/api/*)
enableDns:                  false  // enable once Phase 6 (CloudFront) exists
```

**Conditional wiring:**

- `frontend-hosting.ts`: if `enableCloudFront=true`, use the ACM cert as `viewerCertificate` and `bodas.aws.pelsmi11.website` in `alternateDomainNames` for the CloudFront distribution (covers both the default S3 behavior and the `/api/*` ALB behavior — same distribution, same cert).
- `compute-backend.ts`: the ALB listener 443 only needs the cert if `enableHttps=true` is used to test the ALB directly (bypassing CloudFront) in dev; in the normal single-domain flow, TLS is terminated at CloudFront and CloudFront→ALB can use HTTP or a CloudFront-issued cert on the origin.

**New CfnOutputs:**

- `AppDomainName` (`bodas.aws.pelsmi11.website`)
- `CertificateArn`

**Manual post-deploy steps:**

1. Deploy the stack. CDK requests the ACM cert and writes its DNS validation record into the imported zone.
2. Wait for the ACM cert to reach `ISSUED` (typically 5-30 minutes). No registrar or Cloudflare change is needed — delegation is already in place.
3. Test: `nslookup bodas.aws.pelsmi11.website` should resolve to CloudFront; `curl https://bodas.aws.pelsmi11.website/api/v1/...` should reach the backend through the `/api/*` behavior.

**SAA-C03 mapping:**
- **Domain 2 (Network):** Route 53 as authoritative DNS, a single Alias record (free at AWS) for the whole app.
- **Domain 3 (Security):** ACM for free TLS certificates, DNS validation, encryption in transit, TLS terminated once at the edge for both frontend and API.
- **Exam trap:** Certificate for CloudFront must be in `us-east-1` (N. Virginia). Since a single hostname (not a wildcard) is used, this is a plain DNS-validated cert, not a wildcard.
- **Reliability hardening (audit R3, see Phase 15):** attach a `CfnHealthCheck` to the `bodas.aws.pelsmi11.website` Alias record with `evaluateTargetHealth: true`, and configure a primary/secondary failover routing policy for cross-region DR.

---

## Phase 8 — Cross-Stack Outputs for Workers SAM ✅

> **Closed 2026-10-10.** Stack `bodas-workers-prod` is deployed (Lambda nodejs24.x, SQS + DLQ, EventBridge rule) and persistent. As built:
> - The worker receives three **stable** values through SAM `parameter_overrides` in `samconfig.toml` (gitignored): `PhotosBucketName`, `WebhookParameterName=/bodas/backend/moderation-webhook` (SSM, since Phase 4 — not `WebhookSecretName`/Secrets Manager) and `WebhookUrl=https://bodas.aws.pelsmi11.website/api/v1/webhooks/moderation`.
> - None of them comes from the ephemeral stack, on purpose: an `Fn::ImportValue` from `BodasInfrastructureIacStack` would break (or block `npm run down`) on every cycle. The webhook goes through CloudFront, so its URL never changes.
> - CDK outputs for reference: `WebhookUrl` (in `BodasEdgeStack`), `S3BucketName`, `WebhookParameterName`/`WebhookParameterArn` (ephemeral stack), Cognito ids (`BodasIdentityStack`).
> - `pnpm deploy:dev|prod` now pass `--resolve-s3 --capabilities CAPABILITY_IAM` (samconfig environments do not inherit from `default`).
> - Verified: S3 `Object Created` → EventBridge → SQS → Lambda → Rekognition (`Approved`) → webhook through CloudFront/ALB → backend → Redis → SSE `new-photo` 3 s after `confirm`; DLQ empty.
> - Operational note: with the backend down the webhook returns 502; after 3 receives the message lands in the DLQ and the photo stays `PENDING` (alarm on the DLQ = Phase 10).

**Goal:** Expose the resources created by `bodas-infrastructure-iac` (CDK) so that the `bodas-workers-serverless` (SAM) stack can consume them as cross-stack references. This is the integration point between the two IaC tools.

**No new construct.** Just `CfnOutput` additions in the stack:

| Output | Value | Consumer in workers SAM |
|---|---|---|
| `PhotosBucketName` | `bodas-fotos-storage-<account>` | Already wired in samconfig.toml |
| `WebhookParameterArn` | ARN of SSM parameter `/bodas/backend/moderation-webhook` (was `WebhookSecretArn` before Phase 3) | samconfig.toml must switch to the SSM ARN + `ssm:GetParameter` policy |
| `WebhookUrl` | `https://bodas.aws.pelsmi11.website/api/v1/webhooks/moderation` | Requires Phase 7 (HTTPS) to be functional |
| `CognitoUserPoolId` | `us-east-1_XXXXX` | Future use for admin user provisioning |
| `CognitoUserPoolClientId` | `XXXXX` | Future use for admin client config |

**Why workers stays in SAM (decision rationale):**

The project owner confirmed separation of concerns: CDK manages global infrastructure (networking, security, compute baseline, frontend hosting) while SAM manages the serverless worker (Lambda, SQS, DLQ, EventBridge rule) because the worker code is tightly coupled to the moderation logic. Cross-stack references are passed via SAM `parameter_overrides` (as already done for `PhotosBucketName` and `WebhookSecretName` in `samconfig.toml`).

**Update required in `bodas-workers-serverless/samconfig.toml`:**

Add `WebhookUrl="https://bodas.aws.pelsmi11.website/api/v1/webhooks/moderation"` to both dev and prod `parameter_overrides`. This requires Phase 7 to be deployed first (HTTPS endpoint must exist).

**SAA-C03 mapping:** Domain 4 (Cross-stack references) — passing values between CloudFormation stacks via `Export/ImportValue` (in pure CFN) or via parameter overrides (in SAM importing CDK outputs).

---

## Phase 9 — Security Hardening (Optional, Flag-Gated)

**Goal:** Add Well-Architected Security pillar items that are cost-prohibitive or slow to deploy in ephemeral dev mode. All gated by `ENABLE_SECURITY_HARDENING=false` default.

**New construct:** `lib/constructs/security-hardening.ts`

**AWS resources (all conditional on the flag):**

| Resource | Purpose | Default |
|---|---|---|
| **KMS Customer Managed Key** | Encrypt S3, SQS, Secrets, CloudWatch logs | Use AWS-managed keys in dev |
| **WAF Web ACL** | AWS Managed Core rule set + rate limit 100 req/5min + SQLi + IP reputation | Off in dev |
| **CloudTrail** | Multi-region trail to dedicated S3 bucket with lifecycle to Glacier | Off in dev |
| **AWS Config** | Compliance rules (S3 public access blocked, encryption enabled, etc.) | Off in dev |
| **S3 access logs** | Enable server access logging on photos bucket to dedicated log bucket | Off in dev |
| **Amazon GuardDuty** (audit S4) | Continuous threat detection: root credential usage, anomalous API/S3 access | Off in dev |
| **AWS Security Hub CSPM** (audit S4) | Aggregate findings from GuardDuty/Config/Inspector; CIS AWS Foundations Benchmark v1.4 + AWS FSBP standards | Off in dev |
| **IAM Access Analyzer** (audit S4) | Detect public/cross-account access to S3, IAM roles, KMS keys, SQS, Lambda | Off in dev |
| **Custom NACLs per subnet tier** (audit L1) | Stateless defense-in-depth on top of SGs (deny all except explicit flows) | Use default NACL in dev |

**Cost note:** KMS CMK costs ~$1/month per key + $0.06 per 10,000 API calls. CloudTrail costs ~$2/month per trail. AWS Config costs ~$0.003 per configuration item recorded. GuardDuty ~$1-5/month per account depending on volume; Security Hub ~$0.0030 per check per region; IAM Access Analyzer is free for the account-level analyzer. In ephemeral dev (deploy/destroy daily), these add up. Production-only.

**SAA-C03 mapping:** Domain 3 (Security) — KMS for encryption at rest, WAF for layer 7 protection, CloudTrail for audit, AWS Config for compliance, GuardDuty/Security Hub/Access Analyzer for continuous detection and posture management.

---

## Phase 10 — Reliability (CloudWatch Alarms, Optional)

**Goal:** Proactive monitoring of failure modes. Gated by `ENABLE_ALARMING=false` default to avoid noise in dev.

**New construct:** `lib/constructs/monitoring.ts`

**AWS resources:**

| Resource | Threshold | Action |
|---|---|---|
| **SNS Topic** `bodas-alerts` | — | Email subscription (set manually post-deploy) |
| **CloudWatch Alarm** ALB 5xx | `HTTPCode_Target_5XX_Count > 1` for 5 min | Notify SNS |
| **CloudWatch Alarm** Lambda errors | `Errors > 0` for 5 min (when Phase 8 lambda exists) | Notify SNS |
| **CloudWatch Alarm** SQS DLQ depth | `ApproximateNumberOfMessagesVisible > 0` for 5 min | Notify SNS |
| **CloudWatch Alarm** Redis evictions | `Evictions > 0` for 5 min | Notify SNS |
| **CloudWatch Alarm** ECS CPU | `CPUUtilization > 90%` for 10 min | Notify SNS |
| **AWS Backup Plan** (audit R2, see Phase 15) | Daily snapshot of photos bucket (S3 continuous backup), Cognito user-pool export, Secrets; copy cross-Region; Vault Lock for immutability | Restore test quarterly |
| **CloudWatch Alarm** Service quota utilization (audit R4, see Phase 15) | `ServiceQuota` metric > 80% of limit (Lambda concurrent executions, ALB targets, ECS tasks, SQS in-flight, Secrets Manager API rate) | Notify SNS + auto request quota increase |

**SAA-C03 mapping:** Domain 1 (Reliability) — proactive monitoring, DLQ-based failure detection, CloudWatch as the central observability service. Plus (audit R2/R4, see Phase 15) — DR backup-and-restore strategy, RTO/RPO definition, restore testing, and service-quota alarms.

---

## Phase 11 — CI/CD (Postponed)

**Decision:** Postponed indefinitely. The project operates in ephemeral dev mode (manual `cdk deploy` and `cdk destroy`). CI/CD would be appropriate for a production account.

When the project moves to production, the following 4 GitHub Actions workflows would be needed:

1. **`bodas-infrastructure-iac/.github/workflows/cdk.yml`**
   - On PR: `cdk diff` and comment on the PR.
   - On push to `main`: `cdk deploy --require-approval never`.

2. **`bodas-backend-core/.github/workflows/deploy.yml`**
   - On push to `main`: build Docker image → push to ECR → `aws ecs update-service --force-new-deployment`.

3. **`bodas-frontend/.github/workflows/deploy.yml`**
   - On push to `main`: `pnpm build` → `aws s3 sync dist/ s3://frontend-bucket` → `aws cloudfront create-invalidation --paths "/*"`.

4. **`bodas-workers-serverless/.github/workflows/deploy.yml`**
   - On push to `main`: `sam build` → `sam deploy`.

**SAA-C03 mapping:** Domain 4 (Deployment) — automated pipelines, immutable artifacts, blue-green or rolling deployments.

---

## Execution Order (Recommended)

```
Phase 3 (always-alive layer: Cognito create/import + SSM parameters)
   │                                  Phase 4 (backend RBAC, parallel)
   ▼                                     │
Phase 5 (ECS + ALB) ──────────────┐◄─────┘
   │                              │
   ├─► Phase 6 (Frontend/S3+CF)   │   (parallel after Phase 5)
   │                              │
   └─► Phase 7 (DNS+ACM) ─────────┘─── (depends on Phases 5 and 6 for HTTPS)
              │
              ▼
         Phase 8 (cross-stack outputs for workers)
              │
              ▼
          Phase 9 (security hardening, optional)
          Phase 10 (monitoring, optional)
               │
               ▼
          Phase 11 (CI/CD, postponed until production)
               │
               ▼
          Phases 12-16 (optional hardening, see Audit Findings)
             - Phase 12: S3 Gateway Endpoint + lifecycle + cost tags + budgets
             - Phase 13: ElastiCache Redis hardening (TLS + at-rest + AUTH + Multi-AZ)
             - Phase 14: Identity hardening (Cognito MFA + password policy + admin group)
             - Phase 15: Disaster Recovery & Backup (RTO/RPO, AWS Backup, Route 53 health checks, quotas)
             - Phase 16: Detection & observability (GuardDuty, Security Hub, Access Analyzer, X-Ray, Insights, secrets rotation)
```

**Total estimated effort (phases 3-8):** 13-20 hours of focused work. **Phases 9-10 (optional):** +4-6 hours. **Phases 12-16 (optional hardening, see Audit Findings):** +8-12 hours total; each phase is independent and flag-gated (`ENABLE_*=false` default in dev) so they can be adopted individually before a production cutover.

---

## References

- AWS Well-Architected Framework: https://docs.aws.amazon.com/wellarchitected/latest/framework/welcome.html
- AWS CDK v2 Developer Guide: https://docs.aws.amazon.com/cdk/v2/guide/
- AWS SAA-C03 Exam Guide: https://aws.amazon.com/certification/certified-solutions-architect-associate/
- AWS SAM Developer Guide: https://docs.aws.amazon.com/serverless-application-model/latest/developerguide/

---

## Audit Findings — Well-Architected & SAA-C03 Compliance Gaps

> **Purpose:** Audit of the current `bodas-infrastructure-iac` implementation against the AWS Well-Architected Framework (Security, Reliability, Cost Optimization, Performance Efficiency pillars) and the SAA-C03 exam domains, conducted against the downloaded docs in `docs/saa-c03/`.
>
> **Scope:** The 6 constructs (`networking`, `cache`, `storage`, `security`, `identity`, `ssm-tunnel`), `config.ts`, `stack.ts`, and the entry point. Phases already planned (1-11 under the current numbering) are referenced; this section enumerates the gaps NOT yet covered and proposes Phases 12-16.
>
> **Priority scale:** **High** = real security/cost/reliability risk or a direct SAA-C03 exam topic; **Medium** = best-practice gap that the SAA-C03 exam or the WA framework flags; **Low** = defense-in-depth nice-to-have.
>
> **Note on the SAA-C03 domain numbering used here:** this section uses the **official exam guide** mapping (Domain 1: Secure; Domain 2: Resilient; Domain 3: High-Performing; Domain 4: Cost-Optimized). The pre-existing rows in the Status Overview above use an earlier informal mapping and are left untouched to keep the diff minimal.

### Master gap table

| ID | Gap | Location (file:line) | WA Pillar / BP | SAA-C03 Task | Priority | Addressed by |
|---|---|---|---|---|---|---|
| S1 | ElastiCache Redis: no transit encryption (TLS) | `lib/constructs/cache.ts:26` | Security SEC09-BP02, SEC02-BP03 | 1.3 | High | Phase 13 |
| S2 | ElastiCache Redis: no at-rest encryption | `lib/constructs/cache.ts:26` | Security SEC08-BP02 | 1.3 | High | Phase 13 |
| S3 | Cognito: no MFA and no explicit password policy | `lib/constructs/identity.ts:22` | Security SEC02-BP01 | 1.1 | Medium | Phase 14 |
| S4 | No GuardDuty, Security Hub, or IAM Access Analyzer | (absent) | Security SEC04, SEC03-BP07 | 1.2 | Medium | Phase 9 (fold-in) + Phase 16 |
| S5 | Webhook secret has no automatic rotation | `lib/constructs/security.ts:18` | Security SEC02-BP05 | 1.3 | Medium | Phase 16 (custom Lambda — the secret moves to SSM Parameter Store in Phase 3, which has no native rotation) |
| S6 | No VPC Gateway Endpoint for S3 (Fargate → S3 via NAT) | `lib/constructs/networking.ts` | Security SEC05-BP02 / Cost COST08-BP02 | 1.2 / 4.4 | High | Phase 12 |
| R1 | ElastiCache Redis: single-node, not Multi-AZ replication group | `lib/constructs/cache.ts:26` | Reliability REL10-BP01, REL11-BP03 | 2.2 | High | Phase 13 |
| R2 | No DR plan, no RTO/RPO, no AWS Backup | (absent) | Reliability REL13-BP01..05, REL09-BP01/03 | 2.2 | Medium | Phase 15 (and inline note in Phase 10) |
| R3 | Route 53: no health checks, no DNS failover | Phase 7 (planned) | Reliability REL02-BP01, REL11-BP02 | 2.2 | Medium | Phase 15 (and inline note in Phase 7) |
| R4 | No service-quota monitoring | (absent) | Reliability REL01-BP04/06 | 2.2 | Low | Phase 15 (and inline note in Phase 10) |
| C1 | S3 photos bucket: no lifecycle rules | `lib/constructs/storage.ts:20` | Cost COST04-BP05, COST08-BP03 | 4.1 | High | Phase 12 |
| C2 | No cost allocation tags on any resource | `lib/bodas-infrastructure-iac-stack.ts` | Cost COST03-BP03 | 4.1-4.4 | Medium | Phase 12 |
| C3 | S3 traffic via NAT (~$0.045/GB data processing); a Gateway Endpoint is free | `lib/constructs/networking.ts` | Cost COST08-BP02/BP03 | 4.4 | High | Phase 12 (same fix as S6) |
| C4 | No AWS Budgets, no Cost Anomaly Detection | (absent) | Cost COST01-BP03/06 | 4.4 | Medium | Phase 12 |
| P1 | No X-Ray tracing, no performance KPIs documented | Phase 5 (planned) | Performance PERF05-BP01/07, Reliability REL06-BP07 | 3.2 | Low | Phase 16 (and inline note in Phase 5) |
| P2 | No explicit CloudWatch Container/Lambda Insights | (absent) | Performance PERF02-BP03, Reliability REL06-BP01 | 3.2 | Low | Phase 16 (and inline note in Phase 5) |
| L1 | Default NACLs (no per-tier stateless rules) | `lib/constructs/networking.ts` | Security SEC05-BP02 | 1.2 | Low | Phase 9 (custom NACLs row added) |
| L2 | ALB/Fargate SGs allow all outbound | `lib/constructs/networking.ts:42,58` | Security SEC03-BP02 | 1.2 | Low | Backlog (no phase) |

### Docs inconsistency found (out of WA scope, noted)

- `AGENTS.md` states "All AWS resources" live in `lib/bodas-infrastructure-iac-stack.ts`, but Phase 1 already refactored the stack into the `lib/constructs/` directory. The `AGENTS.md` file is stale and should be updated to reflect the modular structure (construct list, entry point, config).

### Cross-reference summary

- **SAA-C03 coverage gained by Phases 12-16:** Domain 1 (Secure) — encryption in transit/at rest, MFA, GuardDuty, Access Analyzer, rotation; Domain 2 (Resilient) — Multi-AZ Redis, DR/Backup, Route 53 failover, service-quota alarms; Domain 3 (High-Performing) — X-Ray, CloudWatch Insights; Domain 4 (Cost-Optimized) — S3 lifecycle, Gateway endpoint, tags, Budgets, Cost Anomaly Detection.
- **WA pillars addressed:** Security (SEC02/03/04/05/08/09), Reliability (REL01/02/09/10/11/12/13), Cost (COST01/03/04/08), Performance (PERF02/05).

---

## Phase 12 — S3 Gateway Endpoint + Lifecycle + Cost Tags + Budgets (Optional)

**Goal:** Close the S3/NAT cost gap (C3/S6), add S3 lifecycle for the cold post-event photos (C1), apply cost allocation tags across the stack (C2), and set up Budgets + Cost Anomaly Detection (C4). All gated by `ENABLE_S3_HARDENING=false` default in dev.

**Changes (no new construct — modify existing files + add one monitoring construct):**

1. **`lib/constructs/networking.ts`** — add a `CfnVPCEndpoint` for S3 (Gateway type), attached to every private subnet's route table. Free; eliminates the ~$0.045/GB NAT data-processing charge for Fargate→S3 traffic (C3/S6):

   ```typescript
   new ec2.CfnVPCEndpoint(this, "S3GatewayEndpoint", {
     vpcId: this.vpc.vpcId,
     serviceName: `com.amazonaws.${cdk.Stack.of(this).region}.s3`,
     vpcEndpointType: "Gateway",
     routeTableIds: this.vpc
       .selectSubnets({ subnetType: ec2.SubnetType.PRIVATE_WITH_EGRESS })
       .routeTableIds,
   });
   ```

2. **`lib/constructs/storage.ts`** — add `lifecycleRules` to the photos bucket (C1):
   - Transition to `STANDARD_IA` after 30 days.
   - Transition to `GLACIER_IR` after 90 days.
   - Expire (delete) `uploads/` non-current versions after 30 days (keep only the current version for the public-photo flow).
   - Optionally `AbortIncompleteMultipartUpload` after 7 days.

3. **`lib/bodas-infrastructure-iac-stack.ts`** — apply cost allocation tags to the entire stack at synth time (C2):

   ```typescript
   cdk.Tags.of(app).add("Project", config.appName);
   cdk.Tags.of(app).add("Environment", config.devMode ? "dev" : "prod");
   cdk.Tags.of(app).add("Owner", "pelsmi");
   cdk.Tags.of(app).add("CostCenter", "hobby");
   cdk.Tags.of(app).add("ManagedBy", "cdk");
   ```

   Pass `app` into the stack (or expose via a helper in `config.ts`).

4. **New construct `lib/constructs/budgets.ts`** (C4) — gated by `ENABLE_BUDGETS=false`:
   - `AWS::Budgets::Budget` for monthly cost ($50 dev / $150 prod) with 80% and 100% thresholds → SNS topic `bodas-budget-alerts`.
   - **Cost Anomaly Detection** via `AnomalyMonitor` + `AnomalySubscription` (from `aws-cdk-lib/aws-ce`).
   - Reuse an SNS topic (or create one in this construct).

**New env vars in `config.ts`:**

```typescript
enableS3Hardening:        false  // dev: skip lifecycle + endpoint to keep it simple
enableBudgets:            false  // dev: skip Budgets / Anomaly Detection
monthlyBudgetUsd:         50
```

**New CfnOutputs:**

- `S3GatewayEndpointId` — informational.
- `BudgetTopicArn` — for email subscription.

**Validation gate:** `npm run build` + `npm run synth` succeed. Manual: after deploy, verify in VPC console that the S3 Gateway endpoint exists and is attached to the private route tables; verify in S3 console that the lifecycle rule is present; verify in Cost Explorer that the tags appear in the cost allocation report.

**SAA-C03 mapping:**

- **Domain 4 (Cost-Optimized):** Storage tiering (C1), data-transfer cost modeling and reduction (C3, COST08-BP02/BP03), cost attribution and budgets (C2/C4, COST01-BP03, COST03-BP03).
- **Domain 1 (Secure):** Keeping AWS service traffic on the AWS backbone via the Gateway endpoint (S6, SEC05-BP02).

---

## Phase 13 — ElastiCache Redis Hardening: TLS + At-Rest + AUTH + Multi-AZ (Optional)

**Goal:** Fix the single-node, unencrypted, unauthenticated Redis (S1, S2, R1). The current `CfnCacheCluster` is non-replicated and has no encryption. Replace it with a `CfnReplicationGroup` that supports Multi-AZ, in-transit TLS, at-rest encryption, and an AUTH token stored in Secrets Manager. Gated by `ENABLE_REDIS_HARDENING=false` default in dev (because TLS adds certificate-management overhead and Multi-AZ doubles the node cost).

**Changes (modify `lib/constructs/cache.ts`):**

1. Switch from `CfnCacheCluster` to `CfnReplicationGroup` (L1 construct). This unlocks Multi-AZ, replication, and encryption.
2. **Transit encryption (S1):** set `transitEncryptionEnabled: true`. Required to use AUTH tokens.
3. **At-rest encryption (S2):** set `atRestEncryptionEnabled: true`. For production, pass `kmsKeyId` referencing the Phase 9 CMK; in dev, use the default AWS-managed key.
4. **AUTH token (S1):** generate a 32-char secret via Secrets Manager (or reuse a new secret `bodas/backend/redis-auth`) and set `authToken: secret.secretValue.unsafeUnwrap()` (or a dynamic reference). The Fargate task role will be granted read access to this secret.
5. **Multi-AZ + replicas (R1):** set `numNodeGroups: 1` (single shard, keep it simple), `replicasPerNodeGroup: 2` in prod / `1` in dev. Set `automaticFailoverStatus: true`, `multiAzEnabled: true`. The primary endpoint is `attrConfigurationEndpointAddress`; the read endpoint is `attrPrimaryReadEndpointAddress`.
6. **Parameter group:** create a `CfnParameterGroup` with a custom `redis.conf` (e.g., `maxmemory-policy allkeys-lru`, `notify-keyspace-events ""` if pub/sub-only, no persistence since Redis here is a fan-out bus, not a cache-of-record).
7. **Backups:** enable `snapshotRetentionLimit: 1`, `snapshotWindow: "03:00-05:00"` in prod.
8. **Endpoint output:** update `endpointAddress` to `attrConfigurationEndpointAddress` and `endpointPort` to `attrConfigurationEndpointPort`.

**Backend impact (`bodas-backend-core`):** Spring Data Redis client must enable SSL and provide the AUTH password (read from Secrets Manager at startup, same pattern as Phase 4's `SecretsManagerConfig`). Lettuce/Spring default port 6379 with `useSsl=true` and `password=...`. Documented as a backend change, not a CDK change.

**New env vars in `config.ts`:**

```typescript
enableRedisHardening:     false  // dev: keep single node, no TLS
redisAuthSecretName:      "bodas/backend/redis-auth"
redisReplicasPerNode:     1      // 0 = dev (single primary), 1+ = prod with replica
```

**New CfnOutputs:**

- `RedisAuthSecretArn` — for the backend to fetch.
- `RedisReplicationGroupId`.

**SAA-C03 mapping:**

- **Domain 1 (Secure):** Encryption in transit and at rest (SEC09-BP02, SEC08-BP02); secrets in Secrets Manager (SEC02-BP03).
- **Domain 2 (Resilient):** Multi-AZ replication, automatic failover, mitigation of single points of failure (REL10-BP01, REL11-BP02/BP03, REL04-BP02 — loosely coupled).
- **Exam trap:** Redis AUTH tokens require transit encryption; you cannot set `authToken` without `transitEncryptionEnabled=true`.

---

## Phase 14 — Identity Hardening: Cognito MFA + Password Policy + Admin Group (Optional)

**Goal:** Close the Cognito security gaps (S3). Today, the User Pool has no MFA, no explicit password policy, and the `admin` group is created manually (per Phase 4). Bring all of this into IaC. Gated by `ENABLE_IDENTITY_HARDENING=false` default in dev (MFA hurts the guest UX on a wedding-photo app, so the policy below is **admin-only MFA** + **strong password for everyone**).

**Changes (modify `lib/constructs/identity.ts`):**

1. **Password policy (S3):** add a strong default:

   ```typescript
   passwordPolicy: {
     minLength: 12,
     requireLowercase: true,
     requireUppercase: true,
     requireDigits: true,
     requireSymbols: true,
     tempPasswordValidity: cdk.Duration.days(3),
   }
   ```

2. **MFA (S3):** set `mfa: cognito.Mfa.OPTIONAL` for the User Pool (admins can be forced to enroll later via `AdminSetUserPassword` + `AdminSetUserMFAPreference`, or by switching to `Mfa.REQUIRED` for users in the `admin` group via a pre-token-generation Lambda trigger). Document the admin-MFA strategy in the runbook.
3. **Account-recovery:** set `accountRecovery: cognito.AccountRecovery.EMAIL_ONLY` (default) or `PHONE_WITHOUT_EMAIL` once SMS is provisioned.
4. **Admin group (closes the Phase 4 gap):** create a `CognitoUserPoolGroup` named `admin` with `precedence: 1` and `description: "Wedding admin (event host / moderator)"`. Optionally a second group `superadmin` for break-glass. Document how to add users (`aws cognito-idp admin-add-user-to-group --user-pool-id ... --username ... --group-name admin`).
5. **Advanced security (optional, cost):** `userPoolAddOns: { advancedSecurityMode: cognito.AdvancedSecurityMode.ENFORCED }` — only enable in prod (~$0.05/MAU). Off in dev.
6. **Email configuration:** add `emailSettings` with a verified SES sender (currently relies on Cognito's default; moving to SES is recommended for production deliverability — out of scope here, noted as future).

**New env vars in `config.ts`:**

```typescript
enableIdentityHardening:  false
cognitoMfaMode:           "optional"  // "optional" | "required" (prod)
```

**SAA-C03 mapping:**

- **Domain 1 (Secure):** Strong sign-in (MFA, strong password) — SEC02-BP01; centralized identity provider (Cognito) — SEC02-BP04; RBAC via groups — SEC03-BP06.

---

## Phase 15 — Disaster Recovery, Backup, Route 53 Health Checks, Service Quotas (Optional)

**Goal:** Define and provision DR (R2), add Route 53 health-check-based failover (R3), monitor service quotas (R4), and automate backups. Gated by `ENABLE_DR=false` default in dev (the RTO/RPO chosen here is a hobby-grade "backup-restore" strategy appropriate for the project's scale).

**Changes:**

1. **New construct `lib/constructs/backup.ts`** (R2):
   - `BackupPlan` (AWS Backup) with a daily `BackupRule` for the photos bucket (S3 continuous backup / snapshots), Cognito user-pool export, and SSM parameters / Secrets Manager secrets (Redis AUTH). Schedule `cron(0 3 ? * * *)`, window 4h, lifecycle to cold storage after 30 days, retain 35 days. Copy to a second region (`us-east-2`) for DR.
   - `BackupVault` with `lockConfiguration` (Vault Lock) for immutable retention.
   - **Restore-test schedule:** quarterly `RestoreTestingPlan` (AWS Backup restore testing feature) to validate recoverability (REL12-BP01, REL13-BP03).

2. **Inline note in Phase 7 — Route 53 health checks + DNS failover (R3):**
   In `lib/constructs/dns-certificates.ts` (Phase 7, when implemented), attach a `CfnHealthCheck` (HTTPS, path `/actuator/health` — routed through CloudFront's `/api/*` behavior to the ALB, since there's a single domain now) to the `bodas.aws.pelsmi11.website` Alias record, and set `evaluateTargetHealth: true`. Configure a **primary + secondary failover routing policy** pointing to a future `us-east-2` stack (active-passive, RTO 1h, RPO 1h via the cross-region backup from step 1).

3. **Service-quota monitoring (R4):** in the `Monitoring` construct (Phase 10), add CloudWatch alarms on the `ServiceQuota` metric namespace for: Lambda concurrent executions (80% of 1000), ALB targets per region, ECS tasks per service, SQS in-flight messages, and Secrets Manager API rate. Auto-request a quota increase via an EventBridge rule → Lambda when threshold breaches.

4. **DR documentation (R2):** add a `docs/dr-plan.md` (English) defining per-workload RTO/RPO, the recovery sequence, the comms plan, and the post-incident template. Add the recovery sequence to the `Operational Runbook` section of `doc/PROJECT_OVERVIEW_SAA_C03.md`.

**New env vars in `config.ts`:**

```typescript
enableDr:                 false
drSecondaryRegion:        "us-east-2"
backupRetentionDays:      35
rpoMinutes:               60
rtoMinutes:               60
```

**New CfnOutputs:**

- `BackupPlanId`, `BackupVaultArn`.
- `DrSecondaryRegion` (informational).

**SAA-C03 mapping:**

- **Domain 2 (Resilient):** DR strategies, RTO/RPO, backup and restore (REL13-BP01/02, REL09-BP01/03); multi-AZ / multi-Region failover (REL10-BP01, REL11-BP02); monitoring quotas and acting on them (REL01-BP04/06); restore testing (REL12-BP01).

---

## Phase 16 — Detection & Observability: GuardDuty, Security Hub, Access Analyzer, X-Ray, Insights, Secrets Rotation (Optional)

**Goal:** Layer the security-detection and performance-observability items that the SAA-C03 exam and the WA framework list explicitly. Folded into this phase (instead of Phase 9 / Phase 10) because they are detection/observability concerns that benefit from a single construct. Gated by `ENABLE_DETECTION=false` default in dev.

**Changes:**

1. **New construct `lib/constructs/detection.ts`** (S4, already partially folded into Phase 9):
   - **GuardDuty detector** (`CfnDetector`) — enable all data sources (S3, Kubernetes, Malware). In a single-account project this is straightforward; for an org, delegate to the security account.
   - **Security Hub** (`CfnHub` + standards: `cis-aws-foundations-benchmark` v1.4 + `aws-foundational-security-best-practices`). Findings → SNS `bodas-security-findings`.
   - **IAM Access Analyzer** (`CfnAnalyzer`) — type `ACCOUNT`, finds public/cross-account access. Findings → same SNS.
   - All in a single region; for multi-region, replicate to `us-east-1` only (cost vs coverage tradeoff).

2. **Inline note in Phase 5 — X-Ray + Container Insights (P1, P2):**
   - On the ECS cluster, `containerInsights: true` is already in the Phase 5 spec — keep it. Add `enableExecuteCommand: false` in prod (replaced with SSM-only access; the tunnel host is dev-only).
   - On the Fargate task definition, add the **X-Ray daemon container** (image `public.ecr.aws/xray/aws-xray-daemon:latest`, port 2000 UDP, `aws-xray-daemon-write-access` managed policy on the task role). The Spring Boot app uses the AWS X-Ray SDK to trace inbound API calls and outbound S3/Redis/Rekognition calls.
   - Enable **CloudWatch Lambda Insights** on the SAM-side Lambda (separate repo; document in the runbook).
   - Define a small set of **performance KPIs** in `docs/kpis.md` (English): API p50/p95 latency, photo-upload p95 latency, moderation end-to-end p95, Redis publish→SSE-receive p95, ECS CPU/memory utilization, Lambda cold-start rate. Surface them in a CloudWatch dashboard.

3. **Secrets rotation (S5):** the webhook secret now lives in **SSM Parameter Store** (Phase 3), which has no native `RotationSchedule` — rotation becomes a **custom EventBridge Scheduler rule → rotation Lambda** (this trade-off was accepted in Phase 3 in exchange for $0/month storage). The rotation Lambda must (a) generate a new value, (b) `ssm:PutParameter --overwrite` on `/bodas/backend/moderation-webhook`, (c) call a webhook "rotate" endpoint on the backend (e.g., `POST /api/v1/internal/rotate-webhook`) that hot-reloads the in-memory cache, and (d) signal the SAM Lambda to invalidate its in-memory cache (via a `RefreshSecret` EventBridge rule → separate small Lambda, or via a simple `PUT` to a parameter that the Lambda polls). The Redis AUTH secret from Phase 13 stays in Secrets Manager with a native `RotationSchedule` (ElastiCache AUTH rotation benefits from the managed integration). Document the rotation contract in `docs/secrets-rotation.md` (English).
   - Rotation interval: 30 days in prod. Disabled in dev.

**New env vars in `config.ts`:**

```typescript
enableDetection:          false
enableXRay:               false
webhookSecretRotationDays: 30
```

**New CfnOutputs:**

- `GuardDutyDetectorId`, `SecurityHubArn`, `AccessAnalyzerArn`.
- `XRayServiceLinkedRoleArn` (informational).

**SAA-C03 mapping:**

- **Domain 1 (Secure):** Threat detection, centralized log analysis, security event response (SEC04-BP01..04, SEC10); credential rotation (SEC02-BP05).
- **Domain 3 (High-Performing):** X-Ray for end-to-end tracing, performance KPIs, Container/Lambda Insights (PERF05-BP01/03/07, REL06-BP07).

---

## Low-priority backlog (not a phase)

- **L1 — Default NACLs:** the current code uses AWS default NACLs (`allow all`). The Phase 9 update adds a row for custom NACLs per subnet tier. Priority is **Low** because the SGs already enforce least-privilege ingress; NACLs are a defense-in-depth layer. When implemented: deny all inbound on the data-tier private subnets except explicit ephemeral ports for return traffic; deny all outbound from public subnets except 80/443; etc.
- **L2 — Egress SG hardening:** the ALB and Fargate SGs have `allowAllOutbound: true`. Tightening to explicit egress rules (ALB → Fargate 8080/tcp; Fargate → S3 443/tcp via the Gateway endpoint, Fargate → Secrets Manager 443/tcp, Fargate → Cognito 443/tcp, Fargate → Neon 5432/tcp) is a **Low** defense-in-depth item. Documented here as a backlog entry; not a phase.
