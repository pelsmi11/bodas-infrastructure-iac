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

| Phase | Description | Status | Repo | SAA-C03 Domain |
|---|---|---|---|---|
| 1 | Refactor IaC into modular constructs | ✅ Done | `bodas-infrastructure-iac` | Domain 1 (Resilient) |
| 2 | Networking hardening (SGs, NAT EIP) | ✅ Done | `bodas-infrastructure-iac` | Domain 1 + 3 (Security) |
| 0 | Backend RBAC + Secrets Manager sync | 🟡 Pending | `bodas-backend-core` | Domain 3 (Security) |
| 3 | Compute backend (ECR + ECS Fargate + ALB) | 🟡 Pending | `bodas-infrastructure-iac` | Domain 1 + 2 (Compute) |
| 4 | Frontend hosting (S3 + CloudFront + OAC) | 🟡 Pending | `bodas-infrastructure-iac` | Domain 2 (Network) + 5 (Storage) |
| 5 | DNS + ACM (Route 53 + wildcard cert) | 🟡 Pending | `bodas-infrastructure-iac` | Domain 2 (Network) + 3 (Security) |
| 6 | Cross-stack outputs for workers SAM | 🟡 Pending | `bodas-infrastructure-iac` | Domain 4 (Cross-stack refs) |
| 7 | Security hardening (KMS, WAF, CloudTrail) | ⚪ Optional | `bodas-infrastructure-iac` | Domain 3 (Security) |
| 8 | Reliability (CloudWatch alarms, DLQ monitoring) | ⚪ Optional | `bodas-infrastructure-iac` | Domain 1 (Reliability) |
| 9 | CI/CD (4 GitHub Actions workflows) | ⚪ Postponed | All 4 repos | Domain 4 (Deployment) |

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

## Phase 0 — Backend RBAC + Secrets Manager Sync (parallel, in `bodas-backend-core`)

**Goal:** Close two Well-Architected Security gaps in the Spring Boot backend:
1. Implement real role-based access control on `/api/v1/admin/**` endpoints.
2. Stop reading the webhook secret from a plain environment variable; read it from AWS Secrets Manager at runtime so both ends (Lambda and Spring Boot) verify against the same source of truth.

**Files to modify in `bodas-backend-core`:**

| File | Change |
|---|---|
| `web/config/SecurityConfig.java` | Add `JwtAuthenticationConverter` mapping `cognito:groups` claim to `ROLE_ADMIN`. Add `@EnableMethodSecurity`. |
| `web/controller/admin/AdminEventController.java` | Add `@PreAuthorize("hasRole('ADMIN')")` on every method. |
| `web/controller/admin/AdminPhotoController.java` | Same as above. |
| `web/controller/admin/AdminUserController.java` | Same as above. |
| `web/config/SecretsManagerConfig.java` (new) | Bean that reads `bodas/backend/moderation-webhook` from Secrets Manager at startup (or lazily) and exposes the value. |
| `web/controller/WebhookController.java` | Replace `@Value("${app.webhook.secret}")` with injection of the new bean. |
| `application.yml` | Remove `app.webhook.secret: ${WEBHOOK_SECRET}`. Add `app.secrets.moderation-name: ${MODERATION_SECRET_NAME}` (already present). |
| `build.gradle` | Remove `spring-boot-starter-websocket` (vestigial; SSE is used). |
| `.env.example` | Mark `WEBHOOK_SECRET` as deprecated. |

**Cognito setup prerequisite:** Create a Cognito User Pool group named `admin`. Users added to this group will be granted admin access. This can be done either manually in the AWS Console or by extending the `Identity` construct in `bodas-infrastructure-iac` (out of scope for this phase).

**Validation:** `./gradlew test` (26 existing tests must still pass). Add new tests for the RBAC enforcement (deny non-admin access to admin endpoints).

**SAA-C03 mapping:** Domain 3 (Security) — principle of least privilege, centralized secrets management, IAM-driven authorization (Cognito groups as claims).

---

## Phase 3 — Compute Backend (ECR + ECS Fargate + ALB)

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
  ├─ Execution role: ECR pull, CloudWatch logs write, Secrets Manager read
  ├─ Task role: S3 GetObject / HeadObject on photos bucket
  ├─ Container "spring-boot"
  │   ├─ image: <ECR placeholder URI>
  │   ├─ port: 8080
  │   ├─ environment variables (plaintext):
  │   │   SPRING_PROFILES_ACTIVE=prod
  │   │   DB_URL, DB_USERNAME
  │   │   S3_BUCKET_NAME
  │   │   COGNITO_ISSUER_URI
  │   │   AWS_REGION, REDIS_HOST, REDIS_PORT
  │   │   MODERATION_SECRET_NAME
  │   ├─ secrets (from Secrets Manager, injected as env vars at container start):
  │   │   DB_PASSWORD ← from secret bodas/backend/db
  │   │   WEBHOOK_SECRET ← from existing secret bodas/backend/moderation-webhook
  │   └─ logging: awslogs → /ecs/bodas-backend

Application Load Balancer "bodas-alb"
  ├─ subnets: public
  ├─ SG: AlbSecurityGroup
  ├─ Listener 80 (always):
  │   └─ if !ENABLE_HTTPS: forward to Target Group
  │   └─ if ENABLE_HTTPS: redirect 301 → HTTPS
  ├─ Listener 443 (only if ENABLE_HTTPS):
  │   ├─ certificates: ACM api.pelsmi.website (from Phase 5)
  │   └─ forward to Target Group
  └─ Target Group "bodas-backend-tg"
      ├─ port 8080, HTTP
      ├─ health check: /actuator/health, expected 200, interval 30s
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
apiDomainName:              "api.pelsmi.website"
dbUrl:                      "jdbc:postgresql://..."
dbUsername:                 "neondb_owner"
dbSecretName:               "bodas/backend/db"
```

**New construct in `security.ts`:** Add second secret `bodas/backend/db` with empty `secretStringTemplate` and **no** `generateStringKey` (the value is set manually post-deploy via `aws secretsmanager put-secret-value`).

**New CfnOutputs:**

- `EcrRepositoryUri` — for the backend CI to push Docker images.
- `AlbDnsName` — for Route 53 Alias record in Phase 5.
- `EcsClusterName`, `EcsServiceName` — for `aws ecs update-service` in CI.
- `DbSecretArn` — to retrieve the secret ARN for manual setup.

**Manual post-deploy steps (documented in console.log):**

```bash
# 1. Set the Neon DB password in the secret
aws secretsmanager put-secret-value \
  --secret-id bodas/backend/db \
  --secret-string '{"password":"<neon-password>"}' \
  --profile bodas-dev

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
- **Domain 3 (Security):** Secrets from Secrets Manager (not env vars), task role with least-privilege S3 access, private subnet placement, no public IP assignment.
- **Domain 4 (Deployment):** Immutable ECR image tags, container image scanning on push.

---

## Phase 4 — Frontend Hosting (S3 + CloudFront + OAC)

**Goal:** Host the React SPA on S3, served via CloudFront with Origin Access Control (OAC) for secure private S3 access. Support SPA fallback (all unknown paths return `index.html`).

**New construct:** `lib/constructs/frontend-hosting.ts`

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
  ├─ origin: S3 bucket (with OAC)
  ├─ defaultBehavior:
  │   ├─ viewerProtocolPolicy: REDIRECT_TO_HTTPS
  │   ├─ allowedMethods: [GET, HEAD]
  │   └─ cachePolicy: CachingOptimized (managed)
  ├─ customErrorResponses:
  │   ├─ 404 → /index.html (200)
  │   └─ 403 → /index.html (200)
  ├─ defaultRootObject: index.html
  ├─ viewerCertificate: ACM *.pelsmi.website (us-east-1, from Phase 5)
  ├─ alternateDomainNames: [app.pelsmi.website] (if ENABLE_HTTPS)
  ├─ webAclId: WAF ACL (if Phase 7 active)
  ├─ priceClass: PRICE_CLASS_100 (NA + EU only, cheaper)
  └─ removalPolicy: DESTROY (dev)
```

**New env vars in `config.ts`:**

```typescript
frontendBucketName:         "bodas-frontend-<account>"
frontendDomainName:         "app.pelsmi.website"
enableCloudFront:           false  // dev: skip CloudFront, use S3 directly
```

**Dev mode (ENABLE_CLOUDFRONT=false):** Only the S3 bucket is created. The frontend can be served locally with `python -m http.server` from the `dist/` folder, or the bucket can be configured for temporary website hosting.

**New CfnOutputs:**

- `FrontendBucketName` — for `aws s3 sync dist/ s3://...`
- `CloudFrontDistributionId` — for cache invalidation
- `CloudFrontDomainName` — for Route 53 Alias record in Phase 5

**SAA-C03 mapping:**
- **Domain 2 (Network):** CloudFront as global CDN, edge caching.
- **Domain 3 (Security):** OAC prevents direct S3 access, HTTPS redirect, signed requests.
- **Domain 5 (Storage):** S3 for static assets, lifecycle managed by CloudFront cache, no public access.
- **Cost optimization:** PRICE_CLASS_100 reduces edge location count.

---

## Phase 5 — DNS + ACM (Route 53 + Wildcard Certificate)

**Goal:** Provision the public hosted zone for `pelsmi.website`, request a wildcard SSL/TLS certificate, and create Alias records pointing the subdomains to the ALB and CloudFront. This phase "activates" the HTTPS flags in Phases 3 and 4.

**New construct:** `lib/constructs/dns-certificates.ts`

**AWS resources:**

```
Route 53 Hosted Zone "pelsmi.website"
  └─ type: PUBLIC

ACM Certificate "wildcard-pelsmi-website"
  ├─ domainName: *.pelsmi.website
  ├─ subjectAlternativeNames: [pelsmi.website]
  ├─ validation: DNS (Route 53 creates the validation records automatically)
  ├─ region: us-east-1 (required for CloudFront)
  └─ removalPolicy: DESTROY (dev)

A Record Alias "api.pelsmi.website"
  └─ target: ALB DNS (from Phase 3)

A Record Alias "app.pelsmi.website"
  └─ target: CloudFront distribution (from Phase 4)
```

**New env vars in `config.ts`:**

```typescript
domainName:                 "pelsmi.website"
apiSubdomain:               "api"
appSubdomain:               "app"
enableDns:                  false  // disable until registrar NS are updated
```

**Conditional wiring:**

- `compute-backend.ts`: if `enableHttps=true`, use the ACM cert from this construct in the ALB listener 443.
- `frontend-hosting.ts`: if `enableCloudFront=true`, use the ACM cert as `viewerCertificate` and `app.pelsmi.website` in `alternateDomainNames`.

**New CfnOutputs:**

- `HostedZoneId`
- `HostedZoneNameServers` (array of 4 NS records) — must be copied into the domain registrar (Namecheap, Google Domains, etc.)

**Manual post-deploy steps:**

1. Deploy the stack. CDK creates the hosted zone and the ACM cert.
2. The ACM cert starts in `PENDING_VALIDATION` state. CDK auto-creates the DNS validation records in Route 53.
3. Wait for the ACM cert to reach `ISSUED` (typically 5-30 minutes, not the 5-48 hours of email validation).
4. Copy the 4 Name Servers from the CfnOutput.
5. Go to the domain registrar (where `pelsmi.website` is registered) and change the nameservers to the 4 AWS values.
6. Wait for DNS propagation (5-48 hours for full propagation, but typically functional in 30-60 minutes).
7. Test: `dig api.pelsmi.website` should resolve to the ALB, `dig app.pelsmi.website` should resolve to CloudFront.

**SAA-C03 mapping:**
- **Domain 2 (Network):** Route 53 as authoritative DNS, Alias records (free at AWS) for ALB and CloudFront, latency-based or simple routing.
- **Domain 3 (Security):** ACM for free TLS certificates, DNS validation, encryption in transit.
- **Exam trap:** Certificate for CloudFront must be in `us-east-1` (N. Virginia). Since both ALB and CloudFront are in us-east-1 in this project, a single wildcard cert suffices.

---

## Phase 6 — Cross-Stack Outputs for Workers SAM

**Goal:** Expose the resources created by `bodas-infrastructure-iac` (CDK) so that the `bodas-workers-serverless` (SAM) stack can consume them as cross-stack references. This is the integration point between the two IaC tools.

**No new construct.** Just `CfnOutput` additions in the stack:

| Output | Value | Consumer in workers SAM |
|---|---|---|
| `PhotosBucketName` | `bodas-fotos-storage-<account>` | Already wired in samconfig.toml |
| `WebhookSecretArn` | ARN of `bodas/backend/moderation-webhook` | Already wired in samconfig.toml |
| `WebhookUrl` | `https://api.pelsmi.website/api/v1/webhooks/moderation` | Requires Phase 5 (HTTPS) to be functional |
| `CognitoUserPoolId` | `us-east-1_XXXXX` | Future use for admin user provisioning |
| `CognitoUserPoolClientId` | `XXXXX` | Future use for admin client config |

**Why workers stays in SAM (decision rationale):**

The project owner confirmed separation of concerns: CDK manages global infrastructure (networking, security, compute baseline, frontend hosting) while SAM manages the serverless worker (Lambda, SQS, DLQ, EventBridge rule) because the worker code is tightly coupled to the moderation logic. Cross-stack references are passed via SAM `parameter_overrides` (as already done for `PhotosBucketName` and `WebhookSecretName` in `samconfig.toml`).

**Update required in `bodas-workers-serverless/samconfig.toml`:**

Add `WebhookUrl="https://api.pelsmi.website/api/v1/webhooks/moderation"` to both dev and prod `parameter_overrides`. This requires Phase 5 to be deployed first (HTTPS endpoint must exist).

**SAA-C03 mapping:** Domain 4 (Cross-stack references) — passing values between CloudFormation stacks via `Export/ImportValue` (in pure CFN) or via parameter overrides (in SAM importing CDK outputs).

---

## Phase 7 — Security Hardening (Optional, Flag-Gated)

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

**Cost note:** KMS CMK costs ~$1/month per key + $0.06 per 10,000 API calls. CloudTrail costs ~$2/month per trail. AWS Config costs ~$0.003 per configuration item recorded. In ephemeral dev (deploy/destroy daily), these add up. Production-only.

**SAA-C03 mapping:** Domain 3 (Security) — KMS for encryption at rest, WAF for layer 7 protection, CloudTrail for audit, AWS Config for compliance.

---

## Phase 8 — Reliability (CloudWatch Alarms, Optional)

**Goal:** Proactive monitoring of failure modes. Gated by `ENABLE_ALARMING=false` default to avoid noise in dev.

**New construct:** `lib/constructs/monitoring.ts`

**AWS resources:**

| Resource | Threshold | Action |
|---|---|---|
| **SNS Topic** `bodas-alerts` | — | Email subscription (set manually post-deploy) |
| **CloudWatch Alarm** ALB 5xx | `HTTPCode_Target_5XX_Count > 1` for 5 min | Notify SNS |
| **CloudWatch Alarm** Lambda errors | `Errors > 0` for 5 min (when Phase 6 lambda exists) | Notify SNS |
| **CloudWatch Alarm** SQS DLQ depth | `ApproximateNumberOfMessagesVisible > 0` for 5 min | Notify SNS |
| **CloudWatch Alarm** Redis evictions | `Evictions > 0` for 5 min | Notify SNS |
| **CloudWatch Alarm** ECS CPU | `CPUUtilization > 90%` for 10 min | Notify SNS |

**SAA-C03 mapping:** Domain 1 (Reliability) — proactive monitoring, DLQ-based failure detection, CloudWatch as the central observability service.

---

## Phase 9 — CI/CD (Postponed)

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
Phase 0 (backend RBAC, parallel)
   │
   ▼
Phase 3 (ECS + ALB) ──────────────┐
   │                              │
   ├─► Phase 4 (Frontend/S3+CF)   │   (parallel after Phase 3)
   │                              │
   └─► Phase 5 (DNS+ACM) ─────────┘─── (depends on Phases 3 and 4 for HTTPS)
              │
              ▼
         Phase 6 (cross-stack outputs for workers)
              │
              ▼
         Phase 7 (security hardening, optional)
         Phase 8 (monitoring, optional)
              │
              ▼
         Phase 9 (CI/CD, postponed until production)
```

**Total estimated effort (phases 0-6):** 12-18 hours of focused work.

---

## References

- AWS Well-Architected Framework: https://docs.aws.amazon.com/wellarchitected/latest/framework/welcome.html
- AWS CDK v2 Developer Guide: https://docs.aws.amazon.com/cdk/v2/guide/
- AWS SAA-C03 Exam Guide: https://aws.amazon.com/certification/certified-solutions-architect-associate/
- AWS SAM Developer Guide: https://docs.aws.amazon.com/serverless-application-model/latest/developerguide/
