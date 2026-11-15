# Frontend ↔ Backend ↔ Neon — Study Brief (bodas / SAA-C03)

> **About this document.** Study artifact produced with the methodology of the `learning-saa-c03` skill (`.opencode/skills/learning-saa-c03/SKILL.md`). Grounded in the `bodas-infrastructure-iac` project and the downloaded AWS docs in `docs/saa-c03/`.
>
> **Note on the skill:** the skill was just created in this session; opencode needs a **restart** for it to be auto-invocable from keywords (e.g., "SAA-C03", "flashcards", "debrief Phase X") in future sessions. This document was authored applying its rules manually: English, `file:line` citations, SAA-C03 Domain/Task citations, Well-Architected BP codes, and **Exam trap** callouts. No practice questions included by user request (the skill's default "3 practice questions" section is omitted).

---

## Scope

Three doubts discussed, each as its own topic brief:

1. How does the frontend communicate with the backend?
2. Does the backend need internet? How is it given?
3. How does the backend connect to Neon (external managed Postgres) securely?

A closing section ties all three together as a single mental model for the exam.

---

## Topic 1 — Frontend ↔ Backend communication (bodas)

### Definition

The pattern used to let a browser-based SPA (React, hosted on S3+CloudFront) talk to a containerized REST API (Spring Boot on ECS Fargate behind an ALB) over the public internet, with authentication, decoupling for uploads, and real-time push to the UI.

### Architecture in this project (file:line)

| Hop | Component | Phase | Reference |
|---|---|---|---|
| 1 | Guest browser → `https://api.pelsmi.website/...` (ALB) | Phase 3 + 5 | `doc/PHASES_PLAN.md` Phase 3 (ALB listener 443) + Phase 5 (Route 53 Alias + ACM wildcard) |
| 2 | ALB → Fargate task on port 8080 (HTTP, internal) | Phase 3 | `lib/constructs/networking.ts:55-64` (FargateSecurityGroup: ingress 8080 from AlbSecurityGroup only) |
| 3 | Guest photo upload: browser → **presigned S3 URL** (direct, never via backend) | Phase 3 backend | `doc/PROJECT_OVERVIEW_SAA_C03.md` §3.1 + §4.1 step [3] |
| 4 | Real-time wall: browser ↔ Spring Boot via **SSE** + **Redis Pub/Sub** fan-out across ECS tasks | Phase 3 backend | `doc/PROJECT_OVERVIEW_SAA_C03.md` §3.2 "Real-time pipeline" + §3.2 "Why Redis Pub/Sub" |
| 5 | Auth: **Cognito JWT** in `Authorization: Bearer ...`; groups → `ROLE_ADMIN` via `JwtAuthenticationConverter` | Phase 0 (backend) + Phase 3 (deploy) | `doc/PHASES_PLAN.md` Phase 0 |
| 6 | SPA delivery: CloudFront → S3 frontend (OAC), `viewerProtocolPolicy: REDIRECT_TO_HTTPS`, ACM cert in `us-east-1` | Phase 4 + 5 | `doc/PHASES_PLAN.md` Phase 4 + 5 |

### When to use this pattern

- SPAs that need global low-latency delivery (CloudFront edge caching).
- APIs that benefit from L7 routing, WAF attachment, and managed TLS (ALB).
- Workloads with bursty or unpredictable traffic (ALB + Fargate Auto Scaling).
- Systems with a real-time UI (SSE / WebSocket) that needs cross-task fan-out (Redis Pub/Sub).

### When NOT to use it

- **Internal-only APIs** that are never called from a browser → API Gateway + VPC private link, or a private ALB with no public Route 53 record.
- **Synchronous request-response without real-time needs** → a simpler ALB→ECS without SSE/Redis.
- **A monolith where the SPA and the API are served from the same origin** → a single ALB with path-based routing is enough (no separate CloudFront/SPA hosting needed).

### SAA-C03 mapping

- **Domain 2 — Design Resilient Architectures, Task 2.1** ("Scalable and loosely coupled architectures"): decoupling the upload path via presigned S3 URLs; SSE + Redis Pub/Sub as a loose-coupled event channel.
- **Domain 3 — Design High-Performing Architectures, Task 3.2** ("Decoupling workloads so that components can scale independently") + **Task 3.4** ("Edge networking services: CloudFront").
- **Domain 1 — Design Secure Architectures, Task 1.2** ("Secure application access": HTTPS + JWT; "AWS service endpoints" covered by the ALB and the VPC endpoints in Topic 2).

### Exam traps

- **"Put the SPA and the API in the same VPC."** Wrong. The SPA is served from S3+CloudFront (edge). Putting it in the VPC destroys the CDN and forces all guests into your private network. The API is in the VPC behind an ALB.
- **"Proxy uploads through the backend."** Wrong at scale. The presigned-URL pattern offloads bytes directly to S3 and lets the backend validate metadata only. For 1000 photos you do NOT want 1000 files streaming through your Fargate task.
- **"CloudFront can use any regional ACM cert."** Wrong. CloudFront requires the certificate in `us-east-1` (N. Virginia). This project uses a single wildcard `*.pelsmi.website` in `us-east-1` to cover both ALB and CloudFront.
- **"Use NLB for an HTTP API."** Wrong. NLB is L4 (TCP/UDP) with static IPs; ALB is L7 (HTTP/HTTPS) with routing rules, WAF attachment, host-based routing, and JWT-friendly behavior. Use ALB for REST/HTTPS APIs.

### Well-Architected alignment

- **SEC09-BP02** Enforce encryption in transit (ACM, TLS everywhere, ALB HTTPS listener).
- **SEC03-BP02** Grant least privilege (Fargate Task Role with only `s3:GetObject` / `s3:HeadObject` on the photos bucket).
- **REL04-BP02** Implement loosely coupled dependencies (SQS for the worker; Redis Pub/Sub for the SSE fan-out).
- **COST08-BP03** Implement services to reduce data-transfer costs (CloudFront caches at edge → less origin egress).
- **PERF04-BP01 / BP04** Understand networking impact + use load balancing (ALB across 2 AZs).

### Project implementation status

- **Done (Phases 1–2):** VPC, SGs, NAT EIP, ALB SG.
- **Pending (Phase 3):** ECS + ALB + ECR — designed in `doc/PHASES_PLAN.md` Phase 3.
- **Pending (Phase 4):** S3 + CloudFront + OAC.
- **Pending (Phase 5):** Route 53 + ACM wildcard.

---

## Topic 2 — Backend internet egress (NAT Gateway)

### Definition

How a workload running in a **private subnet** (no public IP, no route to the Internet Gateway) reaches external services that live outside the VPC — in this project: Neon (SaaS Postgres), AWS Secrets Manager, Amazon Cognito, AWS APIs in general, and any external webhook target.

### The 3 options the exam will give you (and which is right)

| Option | Inbound internet | Outbound internet | Cost | Verdict for prod |
|---|---|---|---|---|
| **Public IP on the task** (`assignPublicIp: ENABLED`) | Yes (direct) | Yes (direct, no NAT) | Free | **Never.** Exposes the task to the internet; the SG is no longer the only thing protecting it. Exam answer: wrong. |
| **NAT Gateway** in a public subnet + Elastic IP | No (task stays private) | Yes (egress via NAT) | ~$0.045/h + **$0.045/GB data processing** | **Default for prod.** This project. |
| **NAT Instance** (EC2 with the `amazon/aws-vpc` NAT AMI) | No | Yes | EC2 + patching | Legacy. NAT Gateway is managed, HA within an AZ, higher throughput. Exam answer: do not use. |

### How this project gives the backend internet (file:line)

1. **Private subnets** for the Fargate tasks: `assignPublicIp: DISABLED` (Phase 3 design, `doc/PHASES_PLAN.md` Phase 3 — "ECS Service: assignPublicIp: DISABLED (egress via NAT)").
2. **1 NAT Gateway** in the first public subnet with an **explicitly-allocated Elastic IP**:
   - `lib/constructs/networking.ts:20-27` — `new ec2.CfnEIP(this, "NatEipAllocation${i + 1}", { domain: "vpc" })` for each NAT.
   - `lib/constructs/networking.ts:29-35` — `new ec2.Vpc(..., { natGatewayProvider: ec2.NatProvider.gateway({ eipAllocationIds: eipAllocations.map(e => e.attrAllocationId) }), ... })`.
3. **Stable EIP exported** as a stack output so external services (Neon) can whitelist it:
   - `lib/bodas-infrastructure-iac-stack.ts:60-63` — `new cdk.CfnOutput(this, "NatEipAllocationId", { value: networking.natEips[0] ?? "", description: "Elastic IP del NAT Gateway (para whitelist en Neon PostgreSQL)" })`.
4. **Fargate SG with `allowAllOutbound: true`** for now (`lib/constructs/networking.ts:55-59`). The project's audit flags tightening to explicit egress rules as Low-priority defense in depth (gap **L2**).

### SAA-C03 mapping

- **Domain 1 — Task 1.2** "Designing VPC architectures with security components (SGs, route tables, NAT gateways)".
- **Domain 3 — Task 3.4** "How to design network architecture (subnet tiers, routing, IP addressing)" + "Network connection options (VPN, Direct Connect, PrivateLink)".
- **Domain 4 — Task 4.4** "NAT gateways (NAT instance costs compared with NAT gateway costs)" + "Configuring appropriate NAT gateway types (a single shared NAT gateway compared with NAT gateways for each Availability Zone)" + "Configuring appropriate network routes to minimize network transfer costs (VPC endpoints)".

### Exam traps

- **"Internet Gateway and NAT Gateway are the same thing."** No. **IGW** = bidirectional, for resources with a public IP. **NAT GW** = outbound-only, for resources in private subnets. They live in different route tables.
- **"NAT Gateway is multi-AZ HA."** It is HA **within one AZ**. If the AZ fails, tasks in the other AZ lose egress. For multi-AZ HA egress you put **one NAT per AZ** (cost goes up linearly: ~$32/month per extra NAT, plus the per-GB processing on the extra traffic).
- **"NAT Instance is fine for prod."** No. NAT GW is managed, scales to ~45 Gbps, no patching. NAT Instance is legacy, manual, single-AZ, exam answer = wrong.
- **"Tasks in private subnets can reach the internet."** Only via a NAT. Without a NAT (or a VPC endpoint) the route table drops the traffic to a black hole.

### Cost optimization the exam loves (Domain 4 Task 4.4 → COST08)

Every byte that goes Fargate → NAT → AWS service costs $0.045/GB in NAT data processing. For services that support it, use **VPC Endpoints**:

| Endpoint type | Services | Cost | Use case |
|---|---|---|---|
| **Gateway endpoint** (free) | S3, DynamoDB | $0 | This project: S3 (audit gap **S6/C3**, Phase 10). |
| **Interface endpoint** (PrivateLink) | Secrets Manager, ECR (`api` + `dkr`), CloudWatch Logs, Cognito IDP, Rekognition, etc. | ~$0.01/AZ/h + $0.01/GB | Reduce NAT cost + keep traffic on the AWS backbone. |

This project currently goes Fargate → NAT → S3 / SM / Cognito / ECR / CWL. Phase 10 adds the **S3 Gateway endpoint** (free, audit S6/C3). The Interface endpoints for SM / ECR / CWL are a natural follow-up hardening.

### Well-Architected alignment

- **SEC05-BP01 / BP02** Create network layers + control traffic within layers (public/private subnets, SGs, NAT).
- **SEC05-BP03** Implement inspection-based protection (WAF, Network Firewall) — Phase 7.
- **COST08-BP02 / BP03** Select components / implement services to reduce data transfer costs (VPC Endpoints, CloudFront).
- **PERF01-BP05** Use policies and reference architectures; **PERF04** networking.

### Project implementation status

- **Done (Phase 2):** NAT GW + EIP + SGs.
- **Pending (Phase 3):** Fargate service in private subnets, egress via NAT (designed in `doc/PHASES_PLAN.md` Phase 3).
- **Optional (Phase 10):** S3 Gateway endpoint + cost tags + Budgets — closes audit gap S6/C3.
- **Backlog (gap L2):** tighten Fargate SG egress from `allowAllOutbound: true` to explicit rules per destination (S3, SM, Cognito, Neon:5432, ECR, CWL).

---

## Topic 3 — Backend → Neon (external managed Postgres) — secure access

### Definition

How a workload inside an AWS VPC connects to a managed Postgres database that lives **outside AWS** (Neon, in this project) without exposing the DB, leaking credentials, or sending traffic in the clear. This is the canonical "SaaS DB" pattern and a very common SAA-C03 question.

### Why the usual "private subnet + SG" pattern does NOT apply here

AWS Security Groups only filter traffic **inside your VPC**. The moment a packet leaves via the NAT Gateway to the public internet, the SG is no longer consulted. For an external SaaS DB you cannot use SGs as your perimeter. You need a **different** set of controls.

### The 4-pillar pattern this project uses

| Pillar | Mechanism | Where in the project | WA / SAA-C03 BP |
|---|---|---|---|
| **1. Network isolation + IP allowlist** | Fargate in private subnets → NAT GW with **stable Elastic IP** → Neon whitelists that EIP. | NAT EIP allocation at `lib/constructs/networking.ts:20-27, 29-35`; exported as `NatEipAllocationId` at `lib/bodas-infrastructure-iac-stack.ts:60-63`; used in the Neon console (manual step). | **SEC05-BP01 / BP02** (network layers + control flow) · **COST08** (data transfer) |
| **2. Identity & least privilege for credentials** | DB password stored in **AWS Secrets Manager** (`bodas/backend/db`); Fargate **Task Role** granted `secretsmanager:GetSecretValue` **only** on that secret; password injected as a container env var at task start. | Phase 3 design (`doc/PHASES_PLAN.md` Phase 3 — "DB_PASSWORD ← from secret bodas/backend/db" + Task Role least privilege). | **SEC02-BP03** Store / use secrets securely · **SEC03-BP02** Grant least privilege · **SEC02-BP05** Rotate credentials (audit gap **S5**, Phase 14) |
| **3. Encryption in transit** | JDBC URL includes `?sslmode=require`; Neon enforces TLS on 5432. | `doc/PROJECT_OVERVIEW_SAA_C03.md` §3.2 "Database" + §6.3 "In transit". | **SEC09-BP02** Enforce encryption in transit · Domain 1 Task 1.3 |
| **4. Encryption at rest** | Neon encrypts at rest by default (AES-256). | (Neon-managed) | **SEC08-BP02** Enforce encryption at rest · Domain 1 Task 1.3 |

### The full request path (what happens when Spring Boot calls Neon)

```
Spring Boot JDBC
   │
   │  1. Read DB_PASSWORD from Secrets Manager (Task Role -> GetSecretValue)
   │     v
   │  2. Open TLS connection to neon.tech host:5432 with sslmode=require
   │     v
   │  3. Packet leaves Fargate ENI -> private subnet route table
   │     -> NAT Gateway (public subnet) -> Egress to internet
   │     -> source IP = the NAT EIP
   │     v
   │  4. Neon receives the packet:
   │     - Source IP == whitelisted EIP? -> accept.
   │     - TLS handshake OK? -> continue.
   │     - Password matches? -> login.
   │     - Query runs.
```

If any of those 4 checks fails, the connection is refused. Defense in depth: even if the password leaks, the IP must match; even if the IP leaks, the TLS cert must validate; even if both leak, rotation limits the blast radius.

### When to use which variation (the exam decision tree)

| Variation | When | Cost | Security |
|---|---|---|---|
| **NAT EIP whitelist + TLS + Secrets Manager** (this project) | SaaS DB without PrivateLink. Cheap. Standard. | NAT hourly + per-GB | Strong (3 of 4 pillars) |
| **AWS PrivateLink / Private Networking to the SaaS** (if Neon supports it on your plan) | Compliance forbids public egress; lowest possible attack surface. | ~$0.01/AZ/h + $0.01/GB | **Strongest** (traffic never leaves AWS network) |
| **RDS in the same VPC** (instead of Neon) | You control the network and want SG-only auth. | RDS hourly + storage | SG-protected, no IP whitelist needed (same encryption rules still apply) |
| **Self-hosted Postgres on EC2 in a private subnet** | Legacy / vendor lock-in. **Don't do this.** | EC2 + patching | Worst of all worlds |

### SAA-C03 mapping

- **Domain 1 — Task 1.1** "AWS security best practices (principle of least privilege)"; "Designing a flexible authorization model that includes IAM users, groups, roles, and policies" (the Fargate Task Role).
- **Domain 1 — Task 1.2** "Application configuration and credentials security" (Secrets Manager); "AWS service endpoints" (VPC Endpoints variant).
- **Domain 1 — Task 1.3** "Encryption and appropriate key management" + "Encrypting data at rest (KMS)" + "Encrypting data in transit (ACM using TLS)" + "Rotating encryption keys and renewing certificates" + "Implementing access policies for encryption keys".
- **Domain 3 — Task 3.4** "Network connection options (VPN, Direct Connect, PrivateLink)".

### Exam traps

- **"An SG protects an external DB."** No. SGs only protect resources **with ENIs in your VPC**. For a SaaS DB you need IP allowlisting (this project) or PrivateLink.
- **"sslmode=require is enough."** It is the minimum. `verify-full` (validates the server certificate against a CA) is stronger and is the right answer for "compliance required" questions. `require` encrypts but is vulnerable to MITM.
- **"Put the DB password in the Fargate task definition as a plain env var."** Wrong. Use the Secrets Manager **integration** in the task definition (`secrets: { DB_PASSWORD: { valueFrom: secretArn } }`). The value is injected at container start and never appears in the task definition JSON.
- **"Whitelist the entire CIDR 0.0.0.0/0 in Neon."** Defeats the purpose. The whole point is the **single, stable NAT EIP**.
- **"Use AWS PrivateLink for free."** No. Interface endpoints cost ~$0.01/AZ/hour + $0.01/GB. Gateway endpoints (S3, DynamoDB) are free.

### Well-Architected alignment

- **SEC02-BP03** Store and use secrets securely.
- **SEC03-BP02** Grant least privilege (Task Role scoped to one secret).
- **SEC05-BP01 / BP02** Network layers + traffic control (private subnets, NAT EIP).
- **SEC08-BP02** Enforce encryption at rest.
- **SEC09-BP02** Enforce encryption in transit.
- **SEC02-BP05** Audit and rotate credentials periodically (audit gap **S5**, Phase 14).
- **REL09-BP01 / BP03** Identify and back up all required data; perform backups automatically (Neon PITR covers this on the free tier; AWS Backup alternative is for RDS, not Neon).
- **COST08** Data transfer (PrivateLink variant has a per-GB cost; NAT variant has NAT data processing cost).

### Project implementation status

- **Done (Phase 2):** NAT GW + EIP + SGs.
- **Pending (Phase 3):** Secrets Manager secret + Task Role + `?sslmode=require` — designed in `doc/PHASES_PLAN.md` Phase 3.
- **Optional (Phase 14):** Secrets rotation (audit gap **S5**).
- **Future:** PrivateLink to Neon if/when their plan supports it; AWS Backup is not applicable (Neon is external).

---

## How these 3 topics connect (mental model for the exam)

```
[Guest browser] --HTTPS--> CloudFront (S3 SPA)                [Edge / public]
       |                          |
       | presigned PUT            | HTTPS /api/...
       v                          v
   [S3 photos]                  [ALB :443]
                                  | HTTP 8080
                                  v
                          [Fargate tasks -- private subnet]
                          +---------+---------+---------+--------+
                          v         v         v         v
                       Redis    Secrets Mgr   NAT GW   S3 (via GW endpoint, future)
                       (in-VPC) (in-VPC)        |
                                           EIP whitelisted
                                                |
                                                v
                                          [Neon Postgres]
                                          (TLS, sslmode=require)
```

The exam tests whether you can:

1. **Pick the right service** for each hop (CloudFront vs ALB; ALB vs NLB; S3 vs EBS; NAT vs IGW; RDS vs DynamoDB vs ElastiCache; Secrets Manager vs Parameter Store; NAT Gateway vs NAT Instance; Gateway vs Interface endpoint).
2. **Place each resource in the right subnet tier** (public vs private vs isolated).
3. **Wire auth and secrets correctly** (Cognito → JWT → Spring Security; Secrets Manager → Task Role → env injection; never credentials in code or task definition JSON).
4. **Justify the cost trade-offs** (NAT vs endpoints; CloudFront price class 100; single NAT vs per-AZ; ElastiCache node family; Fargate right-sizing).
5. **State the exam trap** for each choice (cert region for CloudFront; AUTH requires TLS in Redis; ElastiCache at-rest default is `false` for Redis OSS; SGs do not protect external DBs; etc.).

This project (`bodas-infrastructure-iac`) is a working answer key for all of the above.
