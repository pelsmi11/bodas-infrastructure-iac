# Bodas — Wedding Photo System with AI Moderation

> **Comprehensive project documentation aligned with AWS SAA-C03 exam domains and the AWS Well-Architected Framework.**

---

## Table of Contents

1. [Project Summary](#1-project-summary)
2. [Architecture Overview](#2-architecture-overview)
3. [Component Deep-Dive](#3-component-deep-dive)
4. [Data Flow Walkthroughs](#4-data-flow-walkthroughs)
5. [Networking Design](#5-networking-design)
6. [Security Design](#6-security-design)
7. [Cost Analysis](#7-cost-analysis)
8. [Well-Architected Framework Alignment](#8-well-architected-framework-alignment)
9. [SAA-C03 Exam Domain Mapping](#9-saa-c03-exam-domain-mapping)
10. [Operational Runbook](#10-operational-runbook)
11. [Open Items and Future Work](#11-open-items-and-future-work)

---

## 1. Project Summary

**Bodas** (Spanish for "weddings") is a self-service platform that lets event hosts (wedding planners) create shareable events and receive photos from guests in real time, with AI-powered content moderation. The platform is designed to be deployed inexpensively for short-lived events (a single wedding lasts a day) while still demonstrating production-grade AWS architecture patterns.

**Key product features:**

- Event creation with unique QR codes for guest access.
- Frictionless guest upload (no app, no account; the browser generates a UUID for device tracking).
- AI moderation of every photo before public display (using Amazon Rekognition).
- Real-time display of approved photos on a "wall" screen at the venue.
- Admin dashboard to view stats, moderate manually, and revoke inappropriate submissions.

**Why this project exists for the SAA-C03 exam:**

The architecture intentionally exercises a wide range of AWS services that appear in the SAA-C03 exam: VPC (public/private subnets, NAT Gateway, security groups, Network ACLs), S3 (event notifications, lifecycle, CORS, OAC), Cognito (User Pools, JWT validation, groups), ECS (Fargate, Task Definitions, Services, Auto Scaling), ELB (Application Load Balancer), Route 53 (hosted zones, Alias records, DNS validation), ACM (DNS-validated certificates, region requirements), Lambda (event source mappings, IAM execution roles), SQS (standard queues, DLQs, redrive policies), EventBridge (S3 event rules), SSM Parameter Store (SecureString secrets, standard tier), ElastiCache (Redis engine, parameter groups, subnet groups), Rekognition (DetectModerationLabels), and CloudFront (OAC, multi-origin path routing, cache policies, error responses).

---

## 2. Architecture Overview

### 2.1 High-Level Diagram (logical)

```
                        ┌─────────────────────┐
                        │   Guests (mobile)   │
                        │   + Event wall      │
                        │   (browsers)        │
                        └──────────┬──────────┘
                                   │ HTTPS
                                   ▼
                        ┌─────────────────────┐
                        │   CloudFront (CDN)  │  bodas.aws.pelsmi11.website
                        │   + ACM cert        │  (Phase 6 + 7)
                        │  2 origins by path  │
                        └─────┬──────────┬────┘
                     /* (OAC) │          │ /api/* (CachingDisabled)
                              ▼          │
                 ┌─────────────────────┐ │
                 │  S3 Frontend Bucket │ │
                 │  React SPA (dist/)  │ │
                 └─────────────────────┘ │
                                         │
  Admin dashboard: same CloudFront / React SPA + Cognito JWT auth
                                         │
                        ┌─────────────────────┐
                        │     Cognito User    │  JWT issuer for backend
                        │      Pool           │  (always-alive, Phase 3)
                        └──────────┬──────────┘
                                   │ JWT validation
                                   ▼
                        ┌─────────────────────┐
                        │        ALB          │  no public subdomain;
                        │  (CloudFront origin)│  reached via /api/* only
                        └──────────┬──────────┘  (Phase 5 + 6)
                                   │ (port 8080)
                                   ▼
                        ┌─────────────────────┐
                        │   ECS Fargate       │  Spring Boot 3.5
                        │   (Spring Boot)     │  Java 21
                        │   0.5 vCPU / 1 GB   │
                        └────┬────┬──────┬────┘
                             │    │      │
                ┌────────────┘    │      └────────────┐
                ▼                 ▼                   ▼
        ┌─────────────┐   ┌─────────────┐      ┌─────────────┐
        │  S3 Photos  │   │   Redis     │      │  RDS/Neon   │
        │   Bucket    │   │ (ElastiCache)│     │ PostgreSQL  │
        │  + events   │   │  Pub/Sub    │      │  (managed)  │
        └──────┬──────┘   └─────────────┘      └─────────────┘
               │ ObjectCreated:Put (EventBridge)
               ▼
        ┌─────────────┐
        │  SQS Main   │
        │  + DLQ      │
        └──────┬──────┘
               │ (event source mapping, batch 5)
               ▼
        ┌─────────────┐         ┌──────────────────────┐
        │   Lambda    │ ───────►│  Amazon Rekognition  │
        │ (Node.js 20)│         │  DetectModeration-   │
        │             │         │  Labels              │
        └──────┬──────┘         └──────────────────────┘
               │ HTTP POST + X-Webhook-Secret
               ▼
        (back through bodas.aws.pelsmi11.website/api/* → CloudFront → ALB
         → Spring Boot /api/v1/webhooks/moderation)
```

### 2.2 Repository Layout (monorepo of 4 repos)

| Repository | Purpose | Tech |
|---|---|---|
| `bodas-frontend` | React SPA (Vite, Tailwind 4, Zustand) | TypeScript |
| `bodas-backend-core` | Spring Boot REST API + SSE | Java 21, Gradle |
| `bodas-workers-serverless` | Lambda moderation worker | Node.js 20, AWS SAM |
| `bodas-infrastructure-iac` | Global infrastructure (VPC, S3, Cognito, ECS, etc.) | AWS CDK v2, TypeScript |

The IaC and workers are intentionally separate repos. CDK handles "horizontal" infrastructure (resources shared by multiple services: VPC, Redis, S3 photos bucket, Cognito, ALB, CloudFront, frontend hosting). SAM handles "vertical" infrastructure for the specific Lambda function (SQS queue, DLQ, Lambda function, IAM role, EventBridge rule). This separation reduces blast radius: a change in the moderation logic does not require redeploying the entire VPC.

### 2.3 Domain and DNS Strategy

- **Root domain:** `pelsmi11.website`, DNS hosted on Cloudflare (not Route 53). It stays there.
- **Hosted zone:** `aws.pelsmi11.website` in Route 53 (already exists, created manually). Cloudflare delegates the `aws.` subdomain to it via NS records. CDK imports it (Phase 7); it never creates or deletes it.
- **Single subdomain (architecture decision, see `PHASES_PLAN.md` Phase 6):**
  - `bodas.aws.pelsmi11.website` → CloudFront distribution (Phase 6). One distribution, two origins routed by path pattern: `/*` (default) → S3 frontend bucket via OAC; `/api/*` → ALB custom origin with `CachingDisabled` + `AllViewerExceptHostHeader`.
  - The ALB has **no public subdomain of its own** — it is only reached through CloudFront. This replaces the earlier two-subdomain design (`app.` + `api.`), putting CloudFront (Shield Standard, optional WAF) in front of the API too, and eliminating CORS entirely (frontend and API share the same origin).
- **Certificate:** Single-name ACM cert `bodas.aws.pelsmi11.website` in `us-east-1`, validated via DNS. No wildcard needed. (Exam trap: CloudFront requires certificates in us-east-1.)

---

## 3. Component Deep-Dive

### 3.1 Frontend (React 19 + Vite 8)

**State management:** Zustand with the `persist` middleware. The guest UUID is stored in `localStorage` under the key `petals-session`. The UUID is generated on first load via `crypto.randomUUID()` and reused thereafter.

**API client:** `axios` instance configured with `baseURL: import.meta.env.VITE_BODAS_API_URL`. Default `http://localhost:8080/api` in local dev. The production build will set this to `https://bodas.aws.pelsmi11.website/api` (same origin as the SPA — no CORS).

**Real-time updates:** Server-Sent Events (SSE) from `GET /api/v1/events/{token}/stream`. The browser uses the native `EventSource` API. On `new-photo` events, the photo wall prepends the new image to the gallery with a "hero reveal" animation.

**Upload flow:** The user selects a file (or captures with the rear camera on mobile via `<input type="file" capture="environment">`). The frontend calls `POST /api/v1/photos/presigned-url` with `{ eventToken, guestUuid, fileName, contentType }`. The backend returns `{ uploadUrl, s3Key }`. The browser then `PUT`s the file directly to S3 using the presigned URL (10-minute TTL). On success, the frontend calls `POST /api/v1/photos/confirm` with the `s3Key`. The backend validates the S3 object (exists, size, MIME) and creates a `Photo` entity in `PENDING` status.

**QR code:** Generated using `qrcode.react`. Encodes `https://bodas.aws.pelsmi11.website/event/{token}/upload` (or `localhost` in dev). On mobile, the guest scans the QR with their native camera; the browser opens the URL; the upload flow starts.

**Deployment:** Static build (`dist/`) synced to S3 via `aws s3 sync`. CloudFront serves with HTTPS redirect.

### 3.2 Backend (Spring Boot 3.5 / Java 21)

**REST API:** Base path `/api/v1`. Public endpoints (no auth):
- `POST /photos/presigned-url` — generate S3 PUT URL.
- `POST /photos/confirm` — register a confirmed upload.
- `GET /events/{token}/feed` — list approved photos for an event.
- `GET /events/{token}/stream` — SSE endpoint for real-time updates.
- `POST /webhooks/moderation` — receive moderation results from Lambda.
- `GET /health/feed` — health check for the SSE pipeline (Redis pub/sub + listener).

Authenticated endpoints (Cognito JWT, role `ADMIN`):
- `/admin/events/**` — create, update, regenerate-token, activate, deactivate, stats, photos.
- `/admin/photos/**` — list pending, view, update status, batch moderate, batch soft-delete.
- `/admin/users/**` — list, view, list devices, set role, block/unblock devices.

**Persistence:** JPA entities with Hibernate (`ddl-auto: validate` to ensure schema matches Flyway-managed migrations). 4 implemented tables: `users`, `user_devices`, `events`, `photos`. PG native enums for `moderation_status`, `event_status`, `user_role`. JSON column `moderation_details` on `photos` for the moderation reason and source.

**Planned guest membership model:** A future authentication specification will add an `event_participants` many-to-many relationship between `users` and `events`, with a unique `(event_id, user_id)` pair and participation timestamps. The relationship records event membership before a guest uploads a photo, so post-login routing never has to infer membership from `photos`. The browser `guestUuid` remains owned by `user_devices`; after Cognito sign-in, the backend merges that device with the user identified by the JWT `sub` and then creates or refreshes the participation. Cognito groups determine authorization (`ADMIN` versus normal guest), while `event_participants` determines which event or events the user can enter. This is planned design only; no table, migration, session/bootstrap endpoint, or frontend authentication flow has been implemented yet.

**Real-time pipeline:**
1. Lambda POSTs to `/webhooks/moderation` with `X-Webhook-Secret` header.
2. `ModerationService.processModerationResult` updates the `Photo` status to `APPROVED` or `REJECTED`.
3. If approved, `PhotoFeedPublisher` publishes a JSON payload to Redis channel `event-feed:{eventToken}` via `StringRedisTemplate.convertAndSend`.
4. A `RedisMessageListenerContainer` subscribes to the pattern `event-feed:*` and dispatches the payload to in-memory `SseEmitter` lists (one list per event token, managed by `EventFeedStreamService`).
5. Connected browsers receive the SSE `new-photo` event and update the wall.

**Why Redis Pub/Sub:** The backend is designed to run as multiple ECS tasks (horizontal scaling). The Lambda webhook hits one task at random (via ALB round-robin). Without Redis, the photo event would only reach SSE clients connected to that specific task. With Redis, all tasks receive the event and forward it to their local SSE clients.

**Configuration profiles:**
- `dev` — local Redis (127.0.0.1:6379 via docker-compose), Swagger UI enabled, secrets from env vars.
- `prod` — Redis from `REDIS_HOST` (ElastiCache), Swagger disabled, secrets from SSM Parameter Store via Spring Cloud AWS starter (`spring-cloud-aws-starter-parameter-store`, Phase 3).

**Database:** Neon PostgreSQL. Connection via JDBC with `?sslmode=require`. The Neon project whitelists the NAT Gateway EIP (exported from CDK as `NatEipAllocationId`) so the database is only reachable from inside the VPC.

**Build:** Multi-stage Dockerfile with `eclipse-temurin:21-jdk-alpine` (builder) and `eclipse-temurin:21-jre-alpine` (runtime, non-root user `spring`). Layered JAR for optimized Docker layer caching. 26 unit tests, 80% JaCoCo coverage gate enforced in `build.gradle`.

### 3.3 Workers (Node.js 20 + AWS SAM)

**Lambda function:** `ModerationWorkerFunction`. Runtime `nodejs20.x`, handler `app.handler`. Bundled with esbuild to a CJS bundle (~494 KB). Sourced from SQS event source mapping with `BatchSize: 5`.

**Container-aware flow:**
1. S3 fires `ObjectCreated:Put` → EventBridge rule → SQS Main queue.
2. Lambda receives a batch of up to 5 SQS records.
3. For each record, parse the EventBridge envelope, extract `detail.bucket.name` and `detail.object.key`.
4. Call `rekognition.DetectModerationLabelsCommand` with `MinConfidence: 55`.
5. Apply the `DEFAULT_POLICY` thresholds per category (Rude Gestures 55%, Explicit Nudity 60%, Suggestive 65%, Violence 60%, Visually Disturbing 65%, Weapons 60%, Drugs & Tobacco 60%, Alcohol 65%, Hate Symbols 55%).
6. If any label exceeds its threshold, mark as rejected with the reason; otherwise mark as approved.
7. Call `axios.post` to the webhook URL with `{ s3Key, isApproved, reason }` and header `X-Webhook-Secret`.

**Failure handling:** If Rekognition or the webhook fails, the Lambda throws an error. SQS retries the message up to 3 times (`maxReceiveCount: 3`), then sends it to the DLQ. The DLQ is monitored by a CloudWatch alarm (Phase 10) that notifies an SNS topic.

**Webhook secret:** Read from SSM Parameter Store (SecureString `/bodas/backend/moderation-webhook`, `ssm:GetParameter` with `WithDecryption: true`) via `SecretsProvider.getWebhookSecret()` — migrated from Secrets Manager in Phase 3 ($0 vs $0.40/month). Cached in memory for the lifetime of the container to minimize API calls.

**Webhook URL (prod):** `https://bodas.aws.pelsmi11.website/api/v1/webhooks/moderation` (HTTPS, public). The Lambda is **not** in the VPC, so it cannot use an internal ALB. The secret header provides authentication.

### 3.4 Infrastructure (AWS CDK v2)

**Stack entry point:** `bin/bodas-infrastructure-iac.ts`. Reads `.env` via `dotenv/config` and instantiates the stack with the configured `env` (account + region).

**Constructs (modular):**
- `Networking` — VPC, 3 SGs, NAT EIP allocation.
- `Cache` — ElastiCache Redis (subnet group, security group from `Networking`).
- `Storage` — S3 photos bucket (auto-delete in dev).
- `Security` — SSM Parameter Store SecureStrings (webhook + DB password), create/import pattern (Phase 3).
- `Identity` — Cognito User Pool + App Client, create/import pattern (Phase 3: both survive `cdk destroy`).
- `SsmTunnel` — EC2 instance for SSM port forwarding to private subnets (dev only).
- (Phase 5) `ComputeBackend` — ECR, ECS cluster, Fargate task/service, ALB, target group.
- (Phase 6) `FrontendHosting` — S3 frontend bucket, CloudFront distribution with two origins (S3 via OAC + ALB via `/api/*`), OAC.
- (Phase 7) `DnsCertificates` — Route 53 hosted zone, single-name ACM cert, one Alias record.
- (Phase 9) `SecurityHardening` — KMS CMK, WAF, CloudTrail, Config.
- (Phase 10) `Monitoring` — CloudWatch alarms, SNS topic.

**Configuration:** `lib/config.ts` reads environment variables with sane defaults. Key flags:
- `DEV_MODE` (default `true`): `RemovalPolicy.DESTROY` + `autoDeleteObjects` everywhere.
- `CREATE_COGNITO` / `CREATE_COGNITO_CLIENT` (default `true`): control pool and App Client independently. After each resource is created with `RETAIN`, set its flag to `false` and provide its ID to import it (Phase 3 always-alive pattern).
- `WEBHOOK_PARAMETER_NAME` (default `/bodas/backend/moderation-webhook`): SSM SecureString parameter referenced (never created) by CDK — created once by CLI (Phase 3).
- `ENABLE_HTTPS` (default `false`): ALB listener 443 + ACM cert (Phase 5).
- `ENABLE_CLOUDFRONT` (default `false`): CloudFront distribution (Phase 6).
- `ENABLE_DNS` (default `false`): Route 53 hosted zone + Alias records (Phase 7).
- `ENABLE_AUTOSCALING` (default `false`): ECS desired count 1, min 1 max 1 (Phase 5).
- `ENABLE_SECURITY_HARDENING` (default `false`): KMS, WAF, CloudTrail, Config (Phase 9).
- `ENABLE_ALARMING` (default `false`): CloudWatch alarms (Phase 10).

**Console.log summary:** At synth time, a human-readable summary of all configuration values and exportable environment variables is printed to stdout. This is intentional and requested by the project owner for local development reference.

---

## 4. Data Flow Walkthroughs

### 4.1 Happy Path: Guest Uploads a Photo

```
[1] Guest opens https://bodas.aws.pelsmi11.website/event/{token}/upload in mobile browser
    └─▶ Frontend reads petals-session from localStorage; if empty, generates UUID
    └─▶ Frontend shows upload UI

[2] Guest selects a photo (camera capture or file picker)
    └─▶ Frontend calls POST https://bodas.aws.pelsmi11.website/api/v1/photos/presigned-url
        body: { eventToken, guestUuid, fileName, contentType }
        headers: { Authorization: <Cognito JWT, optional for guests> }
    └─▶ Spring Boot:
        ├─ Validates eventToken against DB (Event.status == ACTIVE)
        ├─ Builds S3 key: uploads/{eventToken}/{guestUuid}/{fileName}_{8charShortId}.{ext}
        ├─ S3Template.createSignedPutURL(bucket, s3Key, Duration.ofMinutes(10), null, contentType)
        └─ Returns { uploadUrl, s3Key }

[3] Frontend PUTs the file directly to S3 using the presigned URL
    └─▶ S3: Bucket receives the object
    └─▶ S3: EventBridge fires ObjectCreated:Put event

[4] Frontend calls POST /api/v1/photos/confirm
    body: { s3Key, eventToken, guestUuid }
    └─▶ Spring Boot:
        ├─ S3Client.headObject(s3Key) → verify exists
        ├─ Check size ≤ 25 MiB
        ├─ Check MIME type (image/jpeg, image/png, image/webp)
        ├─ Check key starts with uploads/{eventToken}/{guestUuid}/  (ownership)
        ├─ INSERT INTO photos (id, event_id, user_id, device_id, s3_key, status, ...)
        └─ Returns 201 with photo entity

[5] EventBridge rule routes the S3 event to SQS Main queue
    └─▶ SQS holds the message until Lambda polls

[6] Lambda polls SQS (batch 5)
    └─▶ For each record:
        ├─ Parse detail.bucket.name, detail.object.key
        ├─ rekognition.DetectModerationLabelsCommand({ Image: { S3Object: { Bucket, Name } }, MinConfidence: 55 })
        ├─ Apply DEFAULT_POLICY thresholds
        └─ POST https://bodas.aws.pelsmi11.website/api/v1/webhooks/moderation
            body: { s3Key, isApproved: true|false, reason: "..." }
            headers: { X-Webhook-Secret: <from SSM Parameter Store> }

[7] Spring Boot receives webhook
    └─▶ WebhookController:
        ├─ Compare X-Webhook-Secret with the expected value (constant-time)
        ├─ ModerationService.processModerationResult({ s3Key, isApproved, reason })
        │   ├─ PhotoRepository.findByS3Key(s3Key)
        │   ├─ photo.setStatus(APPROVED or REJECTED)
        │   ├─ photo.setModerationDetails({ reason, source: "lambda-webhook" })
        │   └─ photo.setModeratedAt(now)
        └─ If approved: PhotoFeedPublisher.publishApprovedPhoto(photo)
            └─▶ StringRedisTemplate.convertAndSend("event-feed:" + token, jsonPayload)

[8] Redis publishes the payload to all subscribers on the event-feed:{token} channel
    └─▶ All ECS tasks have a RedisMessageListenerContainer subscribed to event-feed:*
    └─▶ Each task:
        ├─ RedisConfig listener receives the payload
        └─▶ EventFeedStreamService.dispatchNewPhoto(token, photo)
            └─▶ For each SseEmitter in the in-memory list for that token:
                └─▶ emitter.send(SseEventBuilder.name("new-photo").data(jsonPayload))

[9] All connected browsers receive the SSE event
    └─▶ EventSource handler:
        ├─ Parse the JSON payload
        ├─ Prepend the new photo to the gallery state
        └─ Trigger the "hero reveal" animation

[10] Admin sees the photo in the dashboard
    └─▶ GET /api/v1/admin/events/{id}/photos → list of APPROVED photos
```

### 4.2 Failure Path: Rekognition Rejects a Photo

Same as above until step 6, then:
- Rekognition returns labels including "Explicit Nudity" at 75% confidence.
- The threshold for "Explicit Nudity" is 60%. 75% > 60%, so the photo is rejected.
- Lambda POSTs `{ s3Key, isApproved: false, reason: "Rejected by Rekognition: Explicit Nudity (75%)" }` to the webhook.
- Spring Boot updates the photo to `REJECTED` status.
- The photo is **not** published to Redis, so it does not appear on the wall.
- Admin can review rejected photos via `GET /api/v1/admin/photos?status=REJECTED` and manually approve if needed.

### 4.3 Failure Path: Lambda Webhook Fails

- Lambda POSTs to the webhook but gets a 5xx response (Spring Boot is down or restarting).
- The HTTP error throws inside the Lambda handler.
- SQS marks the record as failed and retries it (visibility timeout 30s, default).
- After 3 failures (`maxReceiveCount: 3`), the message is sent to the DLQ.
- A CloudWatch alarm (Phase 10) fires when DLQ depth > 0 and notifies the operator.
- The operator inspects the DLQ message, fixes the underlying issue (e.g., restarts Spring Boot), and manually redrives the message to the main queue.

---

## 5. Networking Design

### 5.1 VPC Layout

- **CIDR:** `10.0.0.0/16` (CDK default for `Vpc` with 2 AZs).
- **Subnets:** 2 public + 2 private, spread across 2 AZs (`us-east-1b`, `us-east-1c` after truncation).
  - **Public subnets:** Host the NAT Gateway and (future) the ALB.
  - **Private subnets:** Host the ECS Fargate tasks and the ElastiCache Redis cluster.
- **Internet Gateway:** Attached to the VPC (CDK auto).
- **NAT Gateway:** 1 NAT Gateway in the first public subnet, with a custom Elastic IP allocation. This provides egress for the private subnets (needed for Spring Boot to reach Neon PostgreSQL, S3, and SSM Parameter Store).

### 5.2 Security Groups

| SG | Inbound | Outbound | Used by |
|---|---|---|---|
| `AlbSecurityGroup` | 443, 80 from 0.0.0.0/0 (tighten to the CloudFront managed prefix list once Phase 6 is live) | All (to Fargate) | ALB |
| `FargateSecurityGroup` | 8080 from `AlbSecurityGroup` only | All (to S3, Neon, SSM, Redis) | ECS tasks |
| `RedisSecurityGroup` | 6379 from `FargateSecurityGroup` only | None | ElastiCache cluster |
| `SsmTunnelHostSecurityGroup` | None (SSM Session Manager tunnel) | All | SSM tunnel EC2 |

### 5.3 DNS and TLS

- **Route 53 hosted zone** `aws.pelsmi11.website` (pre-existing, delegated from Cloudflare; imported by CDK in Phase 7).
- **Single-name ACM cert** `bodas.aws.pelsmi11.website` in `us-east-1` (Phase 7). DNS-validated automatically by CDK. No wildcard needed (single-domain design).
- **DNS routing:** one A-record Alias — `bodas.aws.pelsmi11.website` → CloudFront distribution. The distribution routes `/api/*` to the ALB origin and everything else to the S3 frontend origin.
- **ALB exposure:** no public DNS record; reached only through CloudFront. Ingress on the `AlbSecurityGroup` should be tightened to the CloudFront managed prefix list once Phase 6 is live (see `PHASES_PLAN.md` Phase 5 note).
- **TLS termination:** at CloudFront (viewer side, `REDIRECT_TO_HTTPS` on both behaviors). CloudFront→ALB can use HTTP or a CloudFront-issued origin cert; the ALB 443 listener with ACM is only needed when testing the ALB directly in dev (`ENABLE_HTTPS=true`).

### 5.4 Connectivity Matrix

| From | To | Protocol | Port | Mechanism |
|---|---|---|---|---|
| Guest browser | CloudFront | HTTPS | 443 | Public DNS (`bodas.aws.pelsmi11.website`), ACM cert |
| Admin browser | CloudFront | HTTPS | 443 | Public DNS, ACM cert |
| CloudFront | S3 frontend | HTTPS | 443 | `/*` behavior, OAC, signed |
| CloudFront | ALB | HTTP/HTTPS | 80/443 | `/api/*` behavior, custom origin |
| Lambda | CloudFront → ALB | HTTPS | 443 | Public URL `bodas.aws.pelsmi11.website/api/*` (Lambda is not in the VPC) |
| ALB | Fargate | HTTP | 8080 | SG reference |
| Fargate | S3 photos | HTTPS | 443 | Gateway endpoint (or NAT) |
| Fargate | Neon Postgres | TCP | 5432 | NAT → EIP → Neon whitelist |
| Fargate | Redis | TCP | 6379 | Within VPC, SG reference |
| Fargate | SSM Parameter Store | HTTPS | 443 | NAT |
| Fargate | Cognito | HTTPS | 443 | NAT (for JWT validation) |
| S3 | EventBridge | — | — | Native event |
| EventBridge | SQS | — | — | Target |
| SQS | Lambda | — | — | Event source mapping |

---

## 6. Security Design

### 6.1 Identity and Access Management

- **Cognito User Pool and App Client** with email sign-in, self-sign-up enabled, email auto-verification. (OAuth/Google sign-in is a future enhancement.) Both are part of the **always-alive layer** (Phase 3): created once with `RemovalPolicy.RETAIN`, then imported by ID on subsequent deploys, so registered users and the App Client ID survive the daily `cdk destroy`. Free — billing is per MAU (10,000 MAU free tier for Lite/Essentials), so idle Cognito resources cost $0.
- **App Client** with `generateSecret: false` (public client for SPAs), `disableOAuth: true` (no hosted UI), `authFlows.userSrp` and `authFlows.userPassword` enabled for SRP and dev password auth.
- **JWT validation:** Spring Boot uses Spring Security OAuth2 Resource Server. The JWT is validated against the Cognito issuer URI (`https://cognito-idp.<region>.amazonaws.com/<userPoolId>`). The `sub` claim is the user identifier.
- **Admin role enforcement (Phase 4):** Cognito groups → `ROLE_ADMIN` via `JwtAuthenticationConverter`. The `@PreAuthorize("hasRole('ADMIN')")` annotation on admin endpoints denies non-admin users.

### 6.2 Secrets Management

- **Storage service (Phase 3 decision):** secrets live in **SSM Parameter Store standard-tier SecureString** parameters (encrypted with the AWS-managed KMS key, $0/month), not Secrets Manager. This follows AWS prescriptive guidance WKLD.03: Parameter Store for frequently-accessed secrets without rotation; Secrets Manager only when automated rotation or its native integrations are needed. Trade-off: no native `RotationSchedule` — rotation (audit S5, Phase 16) becomes a custom EventBridge → Lambda job.
- **Webhook secret** `/bodas/backend/moderation-webhook`. Lambda reads via `ssm:GetParameter` (`WithDecryption: true`) and includes it in the `X-Webhook-Secret` header. Spring Boot reads via Spring Cloud AWS Parameter Store starter (Phase 4) and validates with constant-time comparison (`MessageDigest.isEqual`).
- **DB password** `/bodas/backend/db` (Phase 5). Injected as an environment variable into the Fargate task at startup (the task-definition `secrets:` field accepts SSM parameter ARNs natively). The value is set manually post-deploy via `aws ssm put-parameter --type SecureString --overwrite`.
- **No secrets in environment variables** at rest (Phase 4 change). The only exception is the parameter name itself (e.g., `MODERATION_SECRET_NAME`), not the value.

### 6.3 Data Protection

- **In transit:** TLS everywhere. ACM certificates for ALB and CloudFront. S3 enforces HTTPS via `enforceSSL: true`. Spring Boot serves HTTP behind the ALB (the ALB terminates TLS).
- **At rest:** S3 uses S3-managed encryption (SSE-S3) by default. ElastiCache uses default encryption. RDS/Neon encrypts at rest by default. SSM Parameter Store SecureStrings encrypt with the AWS-managed KMS key. (Phase 9 introduces a customer-managed KMS CMK for additional control.)
- **In use:** No sensitive data is processed in client-side JavaScript. JWT tokens are stored in memory (not localStorage) in the React app to prevent XSS-based exfiltration. (Future: use the `Authorization` header with HttpOnly cookies after Cognito OAuth is enabled.)

### 6.4 Network Security

- **Defense in depth:** Public subnets are isolated from private subnets via route tables. Private subnets have no route to the internet gateway, only to the NAT.
- **Security groups as stateful firewalls:** Each layer (ALB, Fargate, Redis) only accepts traffic from the next layer up. The Redis SG does not allow outbound at all (`allowAllOutbound: false`).
- **No public IPs on Fargate tasks:** `assignPublicIp: DISABLED` on the ECS service. All egress goes through the NAT Gateway.
- **S3 block public access:** `blockPublicAccess: BLOCK_ALL` on the photos and frontend buckets. Access only via OAC (CloudFront) or via the Fargate task role (backend reads via presigned URL, not direct S3 access).

### 6.5 Threat Model Summary

| Threat | Mitigation |
|---|---|
| **SQL injection** | JPA parameterized queries; `@Valid` annotations on DTOs; Flyway-managed schema |
| **XSS** | React auto-escapes by default; CSP headers from CloudFront (future) |
| **CSRF** | Spring Security CSRF disabled for API (token-based auth via JWT, not cookies) |
| **Unauthorized API access** | JWT validation on all `/api/v1/admin/**` routes; `@PreAuthorize("hasRole('ADMIN')")` |
| **Webhook spoofing** | Shared secret in `X-Webhook-Secret` header, constant-time comparison |
| **S3 data exfiltration** | Bucket private, access only via OAC (frontend) or Fargate task role (backend) |
| **Neon DB exfiltration** | DB whitelists only the NAT EIP; no public internet access to the DB |
| **Credential leakage** | Secrets in SSM Parameter Store SecureString, not env vars or code; no `.env` in git |
| **DDoS** | CloudFront (Shield Standard) fronts the entire surface — SPA and API (`/api/*` behavior); Phase 9 adds WAF on the distribution |
| **Lambda abuse** | SQS DLQ + CloudWatch alarm on DLQ depth; Lambda concurrency limits (default 1000) |
| **Insider threat** | CloudTrail logs all API calls (Phase 9); S3 access logs (Phase 9) |

---

## 7. Cost Analysis

### 7.1 Dev Mode (ephemeral, 12 hours/day)

| Resource | Quantity | Hourly cost | Daily cost (12h) |
|---|---|---|---|
| NAT Gateway | 1 | $0.045 | $0.54 |
| ALB | 1 | $0.0225 | $0.27 |
| Fargate task (0.5 vCPU, 1 GB) | 1 | $0.0138 | $0.17 |
| ElastiCache t4g.micro | 1 | $0.0165 | $0.20 |
| S3 photos (10 GB) | — | — | ~$0.02 |
| S3 frontend (100 MB) | — | — | ~$0.001 |
| CloudFront (1 GB egress) | — | — | ~$0.085 |
| Cognito (free tier, always-alive) | 1 user pool | $0 | $0 |
| SSM Parameter Store (standard, 2 params, always-alive) | 2 | $0 | $0 |
| Route 53 hosted zone | 1 | $0.10 | $0.10 (monthly, prorated) |
| SSM tunnel host t4g.nano | 1 | $0.0042 | $0.05 |
| **Total daily (estimated)** | | | **~$1.50** |

**Monthly (30 days × $1.50):** ~$45/month, dominated by NAT Gateway ($16) and ALB ($8) which run 24/7 in dev mode (not just 12 hours).

**Always-alive layer (survives `cdk destroy`, Phase 3):** S3 photos bucket (storage only) + Cognito User Pool and App Client ($0) + 2 SSM parameters ($0) + Route 53 hosted zone ($0.50/month). Total fixed cost with the stack destroyed: **~$0.50/month**.

### 7.2 Production Mode (24/7, low traffic)

Estimated at 1000 photos/day, 100 event attendees, 1 backend task:

| Resource | Monthly cost |
|---|---|
| NAT Gateway | $32.40 |
| ALB | $16.20 |
| Fargate (1 task, 24/7) | $9.93 |
| ElastiCache t4g.micro | $11.88 |
| Lambda (1000 invocations × 1s) | $0.02 |
| S3 (100 GB) | $2.30 |
| CloudFront (50 GB egress) | $4.25 |
| Cognito (free tier) | $0 |
| SSM Parameter Store (standard, 2 params) | $0 |
| Route 53 hosted zone | $0.50 |
| ACM certificate | $0 (free with ALB/CloudFront) |
| Rekognition (1000 images × $0.001) | $1.00 |
| **Total production monthly** | **~$80** |

### 7.3 Cost Optimization Strategies

- **Use Savings Plans** for Fargate in production (~30% discount).
- **Use Reserved Instances** for ElastiCache (~40% discount for 1-year term).
- **S3 Intelligent-Tiering** for the photos bucket (auto-moves cold photos to cheaper storage).
- **CloudFront price class 100** (NA + EU only) instead of 200 or all-edge.
- **Right-size Fargate tasks** based on CloudWatch metrics (Phase 10).
- **NAT Gateway consolidation** for non-prod accounts (1 NAT, not 1 per AZ).

---

## 8. Well-Architected Framework Alignment

The 6 pillars of the AWS Well-Architected Framework are mapped to specific design decisions:

### 8.1 Operational Excellence

| Design decision | Pillar alignment |
|---|---|
| IaC (CDK) for all infrastructure | "Make changes through code" |
| Modular constructs grouped by service | "Small, reversible changes" |
| Console.log summary at synth | "Anticipate failure" (visibility into config) |
| Health check endpoint `/actuator/health` | "Learn from all operational failures" |
| Multi-environment support (dev/prod) | "Frequent, small, reversible changes" |

**Future:** CI/CD pipelines (Phase 11), CloudWatch dashboards, automated runbooks.

### 8.2 Security

| Design decision | Pillar alignment |
|---|---|
| Cognito for authentication | "Strong identity foundation" |
| RBAC via Cognito groups (Phase 4) | "Least privilege" |
| SSM Parameter Store SecureString (not env vars) for secrets (Phases 3 + 4, per WKLD.03) | "Protect data in transit and at rest" |
| S3 block public access + OAC | "Apply security at all layers" |
| Security groups with least-privilege ingress | "Defense in depth" |
| TLS everywhere (ACM, S3 enforceSSL, RDS SSL) | "Encrypt data in transit" |
| S3-managed encryption + KMS (Phase 9) | "Encrypt data at rest" |
| Webhook secret with constant-time comparison | "Protect credentials" |

**Future:** WAF (Phase 9), CloudTrail (Phase 9), AWS Config (Phase 9), secrets rotation.

### 8.3 Reliability

| Design decision | Pillar alignment |
|---|---|
| Multi-AZ VPC (2 AZs) | "Distribute resources across multiple AZs" |
| ALB in 2 public subnets | "Horizontal scaling to absorb load" |
| ECS Service with desired count 1+ | "Recover from failure automatically" |
| Auto Scaling (Phase 5, prod) | "Scale horizontally" |
| S3 versioning on photos bucket | "Backup and disaster recovery" |
| SQS DLQ for failed Lambda invocations | "Implement graceful degradation" |
| S3 event notifications → SQS (not direct Lambda) | "Manage change through automation" |
| Health checks on ALB target group | "Monitor and act on events" |
| Redis Pub/Sub fan-out | "Test disaster recovery procedures" |

**Future:** CloudWatch alarms (Phase 10), cross-region backup, Aurora multi-region (if migrating from Neon to RDS).

### 8.4 Performance Efficiency

| Design decision | Pillar alignment |
|---|---|
| CloudFront CDN (Phase 6) | "Use edge services" |
| ElastiCache Redis for SSE fan-out | "Caching" |
| Connection pooling (HikariCP, default) | "Database optimization" |
| S3 Intelligent-Tiering (future) | "Storage optimization" |
| Fargate right-sized (0.5 vCPU, 1 GB) | "Right-size resources" |
| Lambda with bundling (esbuild) | "Serverless" |
| ARM-based instances (t4g family) | "Use the right technology" |

**Future:** S3 Transfer Acceleration, CloudFront Lambda@Edge for SPA auth, RDS Proxy if connections grow.

### 8.5 Cost Optimization

| Design decision | Pillar alignment |
|---|---|
| `DEV_MODE=true` with `RemovalPolicy.DESTROY` | "Stop spending on undifferentiated heavy lifting" |
| ARM instances (t4g) ~20% cheaper | "Use the right pricing model" |
| Single NAT Gateway (not per-AZ) in dev | "Match supply with demand" |
| S3 auto-delete in dev | "Pay only for what you use" |
| CloudFront PRICE_CLASS_100 | "Choose the right storage class" |
| Serverless Lambda (pay per invocation) | "Analyze and attribute expenditure" |

**Future:** Savings Plans, S3 Intelligent-Tiering, budget alarms, cost allocation tags.

### 8.6 Sustainability

| Design decision | Pillar alignment |
|---|---|
| Ephemeral dev infrastructure (no idle resources at night) | "Minimize environmental impact" |
| ARM instances (20% less energy than x86) | "Use energy-efficient hardware" |
| CloudFront edge caching (less origin load) | "Reduce downstream impact" |
| S3 auto-delete (no orphaned data) | "Minimize data transfer" |

**Future:** AWS Compute Optimizer recommendations, carbon-aware regions, lifecycle policies to Glacier for cold photos.

---

## 9. SAA-C03 Exam Domain Mapping

The AWS Certified Solutions Architect — Associate (SAA-C03) exam has 4 domains. This project covers all of them:

### Domain 1: Design Secure Architectures (30% of exam)

| Topic | Project implementation |
|---|---|
| **Identity and access management** | Cognito User Pool, IAM roles for ECS task and Lambda execution, RBAC via Cognito groups |
| **Application and data security** | SSM Parameter Store SecureString, S3 block public access, OAC for CloudFront, RBAC on admin endpoints |
| **Infrastructure security** | Security groups with least privilege, NACLs (default), VPC with public/private subnets |
| **Data encryption** | TLS in transit (ACM), SSE-S3 at rest, RDS/Neon encryption at rest |

### Domain 2: Design Resilient Architectures (26% of exam)

| Topic | Project implementation |
|---|---|
| **Scalable and loosely coupled architectures** | SQS between S3 and Lambda, Redis Pub/Sub between backend tasks |
| **Highly available architectures** | Multi-AZ VPC, ALB in 2 AZs, ECS service with multiple tasks (auto scaling) |
| **Backup and disaster recovery** | S3 versioning, point-in-time recovery via Neon, planned cross-region backup |

### Domain 3: Design High-Performing Architectures (24% of exam)

| Topic | Project implementation |
|---|---|
| **High-performing storage** | S3 with EventBridge notifications, CloudFront as CDN |
| **High-performing compute** | Fargate for containers, Lambda for event processing, right-sized task definitions |
| **High-performing databases** | Neon PostgreSQL with connection pooling, Redis for caching and pub/sub |
| **High-performing network** | VPC with public/private subnets, CloudFront edge caching |

### Domain 4: Design Cost-Optimized Architectures (20% of exam)

| Topic | Project implementation |
|---|---|
| **Cost-effective storage** | S3 standard for hot data, auto-delete in dev, future Intelligent-Tiering |
| **Cost-effective compute** | Serverless (Lambda, Fargate), ARM instances, right-sized tasks, single NAT |
| **Cost-effective data transfer** | CloudFront reduces egress, same-AZ communication, VPC endpoints for S3 |

### Key SAA-C03 Exam Traps Covered

- **ACM certificate region:** CloudFront certs must be in `us-east-1` (N. Virginia). This project uses one single-name cert (`bodas.aws.pelsmi11.website`) in us-east-1 on the CloudFront distribution — the only public entry point, since the ALB sits behind CloudFront as an origin. (A wildcard would only be needed if multiple subdomains were exposed.)
- **NAT Gateway vs NAT Instance:** NAT Gateway is managed, highly available, and the default for production. This project uses NAT Gateway.
- **S3 OAC vs OAI:** OAC is the modern (2022+) replacement for OAI, supports SSE-KMS, and is required for all new distributions. This project uses OAC.
- **SQS vs SNS:** SQS for durable message queuing (used here), SNS for pub/sub fan-out (not used; Redis used instead).
- **ElastiCache Redis vs Memcached:** Redis supports pub/sub and persistence; Memcached does not. This project uses Redis for both caching and pub/sub.
- **S3 EventBridge vs direct SQS:** EventBridge allows filtering and routing to multiple targets. This project uses EventBridge → SQS for buffering before Lambda.
- **Fargate vs EC2 launch type:** Fargate is serverless (no EC2 management), supports per-task IAM roles, and is preferred for new projects. This project uses Fargate.
- **ALB vs NLB:** ALB for HTTP/HTTPS with advanced routing (used here), NLB for TCP/UDP with ultra-low latency. ALB is the right choice for Spring Boot REST API.
- **Secrets Manager vs Parameter Store:** Secrets Manager is the right exam answer when the question mentions **automatic rotation**, **native RDS/Redshift/DocumentDB integration**, or **cross-account secret sharing**. For static secrets and configuration without rotation, Parameter Store standard SecureString is free and sufficient — which is what this project deliberately uses (Phase 3, per AWS prescriptive guidance WKLD.03). Knowing *when each is right* is the exam skill, not "Secrets Manager always wins".

---

## 10. Operational Runbook

### 10.1 Daily Ephemeral Dev Lifecycle

**One-time bootstrap (Phase 3 — always-alive layer):** create the webhook parameter once with `aws ssm put-parameter --name /bodas/backend/moderation-webhook --value "$(openssl rand -base64 32)" --type SecureString` (order vs the first deploy is irrelevant — CDK only references it). Pool and App Client have independent CREATE flags. Create each once with `RETAIN`, copy `CognitoUserPoolId` / `CognitoUserPoolClientId` into `.env`, then set both flags to `false`. If the pool already exists, keep `CREATE_COGNITO=false` and use `CREATE_COGNITO_CLIENT=true` for one deploy to create only the client. From then on, the daily cycle never recreates Cognito or the parameter.

**Morning: deploy the infrastructure**

```bash
# Activate SSO session (one-time per terminal)
aws sso login --profile bodas-dev

# Verify .env is configured
cat .env

# Synthesize and review the CloudFormation template
npm run synth

# Deploy the stack
npx cdk deploy --profile bodas-dev

# Deploy the workers stack (separate repo)
cd ../bodas-workers-serverless
sam deploy --config-env dev

# Set the Neon DB password in SSM Parameter Store (one-time — the parameter
# is part of the always-alive layer and survives cdk destroy, see Phase 3)
aws ssm put-parameter \
  --name /bodas/backend/db \
  --value '<neon-password>' \
  --type SecureString \
  --overwrite \
  --profile bodas-dev

# Push the backend Docker image
cd ../bodas-backend-core
docker build -t bodas-backend-core .
aws ecr get-login-password --profile bodas-dev | docker login --username AWS --password-stdin <ecr-uri>
docker tag bodas-backend-core:latest <ecr-uri>:latest
docker push <ecr-uri>:latest

# Force ECS to deploy the new task
aws ecs update-service \
  --cluster bodas-cluster \
  --service bodas-backend-service \
  --force-new-deployment \
  --profile bodas-dev

# Sync the frontend to S3
cd ../bodas-frontend
pnpm build
aws s3 sync dist/ s3://<frontend-bucket> --profile bodas-dev
```

**Night: destroy the infrastructure**

```bash
# Destroy the workers stack first (depends on the CDK stack)
cd ../bodas-workers-serverless
sam delete --config-env dev

# Destroy the CDK stack
cd ../bodas-infrastructure-iac
npx cdk destroy --profile bodas-dev
```

### 10.2 Troubleshooting

| Symptom | Likely cause | Fix |
|---|---|---|
| `cdk deploy` fails with "bucket already exists" | Photos bucket created manually or in a previous deploy | Either delete manually or set `CREATE_PHOTOS_BUCKET=false` in `.env` to import |
| Cognito JWT validation fails with 401 | Issuer URI mismatch | Verify `COGNITO_ISSUER_URI` matches the actual pool ID |
| Presigned URL returns 403 | Clock skew or expired URL | Check system clock; URL TTL is 10 minutes |
| Lambda webhook returns 401 | Secret mismatch | Verify both Lambda and Spring Boot read the same SSM parameter (`aws ssm get-parameter --name /bodas/backend/moderation-webhook --with-decryption`) |
| SSE clients don't receive new photos | Redis listener not running | Check `app.redis.listener.enabled=true`; restart Spring Boot |
| ALB health check fails | Task not started or `/actuator/health` not exposed | Check ECS task logs in CloudWatch |
| CloudFront returns 403 on SPA paths | SPA fallback not configured | Verify custom error responses (404 → /index.html) |
| DNS resolution fails for new subdomains | NS not propagated | Wait 24-48 hours; verify delegation with `nslookup -type=NS aws.pelsmi11.website` (must list the 4 `awsdns-*` servers) |

### 10.3 Backup and Recovery

- **Photos bucket:** Versioned. Accidental deletions can be recovered by deleting the delete marker.
- **Neon PostgreSQL:** Neon provides point-in-time recovery (PITR) up to 7 days on the free tier, 30 days on the Pro tier. Branches can be created for testing.
- **SSM Parameter Store:** Parameter Store keeps a history of parameter versions (up to 100). A previous value can be inspected with `aws ssm get-parameter-history` and restored with `aws ssm put-parameter --overwrite`.
- **Cognito User Pool:** No automated backup, but the Phase 3 create/import pattern means the pool is no longer destroyed in the daily cycle — accidental deletion risk is limited to explicit manual actions. (Extra mitigation: export users with `aws cognito-idp list-users` periodically.)

---

## 11. Open Items and Future Work

### 11.1 Immediate (Phases 3, 4, 5, 6, 7)

- Phase 3 (**first** — Phase 5 depends on it): Refactor `identity.ts` and `security.ts` to the create/import always-alive pattern; migrate secrets to SSM Parameter Store.
- Phase 4: Implement RBAC and SSM Parameter Store sync in `bodas-backend-core`.
- Phase 5: Deploy ECS + ALB + ECR.
- Phase 6: Deploy S3 + CloudFront (two origins: SPA + `/api/*` → ALB).
- Phase 7: Request the `bodas.aws.pelsmi11.website` ACM cert in the imported `aws.pelsmi11.website` zone (no NS change needed).

### 11.2 Near-Term (Phases 8, 9, 10)

- Phase 8: Wire up the workers SAM stack with the new HTTPS webhook URL.
- Phase 9: Enable WAF, KMS, CloudTrail, Config for production-grade security.
- Phase 10: Add CloudWatch alarms for ALB 5xx, Lambda errors, SQS DLQ depth.

### 11.3 Long-Term

- **Cognito OAuth + Google sign-in:** Currently the SPA uses SRP auth. Migrating to OAuth with Google as an identity provider will improve UX and enable the "sign in with Google" flow described in the original design doc.
- **Frontend integration:** The `bodas-frontend` repo is currently a mock with simulated data. Once the backend is deployed, the mock services need to be replaced with real `axios` calls to the API.
- **Cognito groups management:** The `admin` group must be created (manually or via CDK extension), and admin users must be added to it.
- **S3 lifecycle policy for photos:** Move photos older than 90 days to S3 Glacier Instant Retrieval for cost savings.
- **Multi-region active-active:** Deploy the stack in `us-east-2` with Route 53 latency-based routing for higher availability.
- **Aurora migration:** Evaluate migrating from Neon to Aurora Serverless v2 for in-VPC database and tighter integration.
- **CI/CD:** Once the project moves to a production account, implement the 4 GitHub Actions workflows described in Phase 11.

---

## References

- AWS Well-Architected Framework: https://docs.aws.amazon.com/wellarchitected/latest/framework/welcome.html
- AWS SAA-C03 Exam Guide: https://aws.amazon.com/certification/certified-solutions-architect-associate/
- AWS CDK v2 Developer Guide: https://docs.aws.amazon.com/cdk/v2/guide/
- AWS SAM Developer Guide: https://docs.aws.amazon.com/serverless-application-model/latest/developerguide/
- Amazon Cognito Developer Guide: https://docs.aws.amazon.com/cognito/latest/developerguide/
- Amazon Rekognition Developer Guide: https://docs.aws.amazon.com/rekognition/latest/dg/
- Amazon ECS Best Practices Guide: https://docs.aws.amazon.com/AmazonECS/latest/bestpracticesguide/
- Spring Boot 3 Reference: https://docs.spring.io/spring-boot/docs/3.5.x/reference/
- React 19 Documentation: https://react.dev/
