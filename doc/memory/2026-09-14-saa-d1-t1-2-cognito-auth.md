# SAA-C03 Educational Record — Domain 1 Task 1.2 (Unified Auth & Access)

**Feature**: 001-unified-auth-access · **Date**: 2026-09-14 · **FR-025/SC-009 deliverable**
**Task focus**: Domain 1 "Design Secure Architectures" — Task 1.2: *define application and network access security based on requirements* (authentication/authorization of applications).
**Sources**: local `docs/saa-c03/` + official AWS docs cited with verification dates (constitution Operational Constraints). Durable home at implementation closeout: `bodas-infrastructure-iac/doc/memory/2026-09-14-saa-d1-t1-2-cognito-auth.md`.

---

## (a) Concept explanation

Grounded in this feature's real changes:

1. **User Pool vs Identity Pool.** A Cognito **User Pool** is an OIDC identity provider for application sign-in (directory, tokens, groups). An **Identity Pool** exchanges identities for AWS credentials (IAM). This feature deliberately uses ONLY a User Pool: the anonymous guest is an application-level `guestUuid` (own entity), not an IAM anonymous identity. No Identity Pool was created (task T002 explicitly forbids it).
2. **Public app client vs client secret.** A browser SPA must use a **public client without a secret** (`GenerateSecret: false`, confirmed by T001/T006 — the live client has no `ClientSecret` field). Secret-bearing clients belong to server-side apps; a secret in Vite variables would be a leak. Hosted UI/OAuth disabled.
3. **Access Token vs ID Token.** Cognito Access Tokens carry `iss`, `exp`, `client_id`, `token_use: "access"`, and `cognito:groups`; ID tokens carry profile/PII and are for the app, not authorization. Our backend **rejects ID tokens** (`token_use == "access"` enforced in `CognitoAccessTokenValidator`).
4. **Authentication ≠ authorization.** A valid token proves WHO (authN). Authorization requires role + resource checks: Spring maps `cognito:groups` → `ROLE_ADMIN`, `/api/v1/admin/**` requires `hasRole("ADMIN")`, and **every admin operation filters by `events.admin_id == token.sub`** (ownership), including indistinguishable 404s for foreign resources. Frontend route guards are UX only (FR-016).
5. **Cognito groups vs IAM roles.** `ADMIN`/`GUEST` groups authorize the APPLICATION; they confer zero IAM permissions on AWS resources. IAM roles/policies control AWS APIs. (Exam trap below.)
6. **Token validation chain** (`CognitoJwtDecoderConfig`): JWKS-based signature (lazily fetched), expiry, issuer, plus token_use/client_id. ID tokens rejected; wrong client rejected.
7. **Managed vs imported-by-reference.** CFN import adopts existing resources (supported for `AWS::Cognito::UserPool` and `AWS::Cognito::UserPoolClient`; drift detection: UserPool NO, UserPoolClient YES) — imported-as-reference L2/`from*` constructs cannot configure properties. Import requires: no other stack owns the resource, mapping exactness, Retain policies, semantic verification. Our real run: outputs dropped on import (restored later) and User Pool lacks drift support → manual semantic comparison.
8. **SignUp enumeration.** With email-as-username, `SignUp` may return `UsernameExistsException`; `PreventUserExistenceErrors` mitigates existence reveals on sign-in flows, NOT SignUp (AWS Knowledge Center). Documented residual; neutral messages where the provider allows.

## (b) Local / simulated evidence (mocks — NOT real-service parity)

- Backend 175/175 tests green; JaCoCo **85.87%** (gate 80%) — includes the token validator, authorities mapping, ownership matrix, and reconciliation T1–T7.
- Frontend 30/30 vitest tests (redirect matrix, resend countdown FR-018a, neutral errors, rotation).
- IaC: `npm run build` + `npm run synth` + template comparisons (33/33 baseline parity; T008 single-semantic-difference proof).
- GetUser/identity-provider behaviors were **contractual mocks** (`CognitoGetUserServiceTest`) — explicitly NOT evidence of real-service behavior (FR-024).

## (c) Real-AWS verification (labeled separately)

- **PERFORMED (read-only + authorized identity-stack work)**: bootstrap version check (32), describe/drift checks, gated `cdk import` + `BodasIdentityStack`-only deploys; `PreventUserExistenceErrors: ENABLED` verified live; drift IN_SYNC; exports live.
- **BLOCKED / NOT RUN** (no pre-existing ADMIN account or test inbox provided in session; no interactive browser): full signup/confirm/sign-in E2E with real email, admin-flow verification with a pre-existing admin account, throttled-resend real behavior, SC-001 five-attempt measurement, anonymous QR regression (requires deployed ephemeral environment — intentionally deferred). These branches are recorded as **NOT RUN** and must NOT be claimed from mocks (Constitution VIII).

## Original practice questions (correct answer + every distractor explained)

**Q1.** A wedding-photo SPA must let guests sign in with email/password and let the backend authorize admin operations without storing browser-held secrets. Which design fits?
- A. User Pool public client (no secret); backend validates Access Token claims incl. `cognito:groups` ✔ **correct** — public SPA + server-side claim validation = least-trust browser.
  - B (client with secret in Vite vars): secrets shipped to browsers are extractable; distractor confuses backend-client secrets with SPA needs.
  - C. Identity Pool + IAM roles for admin checks: confuses application authN with IAM resource auth; over-grants and breaks the guestUuid model.
  - D. Storing ID tokens in Zustand and trusting `cognito:username` server-side: ID tokens are profile-only and client-stored tokens are not a trust anchor.
**Correct: A.**

**Q2.** The backend receives `Authorization: Bearer <token>` where the token's `token_use` is `"id"`. What should the resource server do, and why?
- A. Accept it: ID tokens carry the user profile. — profile claims ≠ authorization; they include PII and lack `client_id` scoping in the same way.
- B. Reject it: the validator requires `token_use=access` because access tokens carry `cognito:groups` and are the OAuth2 bearer for APIs. **Correct.**
- C. Decode without verifying signature: unverified tokens are attacker-controlled input.
- D. Verify only that the email attribute exists: attributes can be forged without signature checks.
**Correct: B.**

**Q3.** After a gated `cdk import` of `AWS::Cognito::UserPoolClient`, which statement about drift detection and outputs is TRUE?
- A. Both UserPool and UserPoolClient support drift detection, and outputs are always preserved on import. — UserPool does NOT support drift detection, and import drops outputs.
- B. Drift detection is unsupported for UserPool, supported for UserPoolClient; import does not apply stack outputs, so a follow-up update restored them. **Correct (matches our T006/T007 runbook).**
- C. Import requires replacing the resources to adopt them — replacement is exactly what the Retain policy + import flow avoids.
- D. Termination protection transfers automatically from the CDK manifest on manual change-set execution — it must be applied via `UpdateTerminationProtection` (our lesson).
**Correct: B.**

## Exam trap

**No confundir grupos de Cognito User Pool (autorización de la aplicación: `ADMIN` → `ROLE_ADMIN` para la API) con roles/policies de IAM (permisos sobre recursos AWS: S3, DynamoDB, etc.).** Un usuario en el grupo `ADMIN` NO gana ningún permiso de AWS; los permisos de recursos siguen viniendo de roles/usuarios IAM. En el examen, la opción que "concede permisos S3 mediante un grupo de Cognito" es siempre el distractor.

## Study pointers

- Cognito token verification: docs.aws.amazon.com/cognito/latest/developerguide/amazon-cognito-user-pools-using-tokens-verifying-a-jwt.html (checked 2026-09-14)
- PreventUserExistenceErrors + SignUp aliases: repost.aws/knowledge-center/cognito-prevent-user-existence-errors (checked 2026-09-14)
- CFN import support & drift matrix: docs.aws.amazon.com/AWSCloudFormation/latest/UserGuide/resource-import-supported-resources.html (checked 2026-09-14)
