# 2026-07-06 — Phase 3 implemented: always-alive layer (Cognito create/import + SSM Parameter Store)

- **Type:** feature
- **Phase:** Phase 3
- **Components:** identity | security | config | stack | bin

## What changed

Implemented the always-alive layer: `Identity` now supports create/import (`CREATE_COGNITO` flag + pool/client IDs in `.env`), and `Security` was migrated from Secrets Manager to an SSM Parameter Store SecureString **reference** (CDK never creates it). Outputs `SecretArn` → `WebhookParameterName` + `WebhookParameterArn`.

## Why

Test users and the webhook secret must survive the daily `cdk destroy`, at $0/month (Cognito 10k MAU always-free; SSM standard parameters free vs Secrets Manager $0.40/secret/month). Per WKLD.03 and the Phase 3 spec in `doc/PHASES_PLAN.md`.

## Files touched

- `lib/constructs/identity.ts` — create/import; types → `IUserPool`/`IUserPoolClient`; throws if import IDs missing.
- `lib/constructs/security.ts` — Secrets Manager removed; `fromSecureStringParameterAttributes` reference only.
- `lib/config.ts` — `createCognito`, `cognitoUserPoolId`, `cognitoUserPoolClientId`, `webhookParameterName` (replaces 3 `moderationWebhookSecret*` fields); `userPoolRemovalPolicy` default → always `RETAIN`.
- `lib/bodas-infrastructure-iac-stack.ts` — new props wiring; outputs renamed.
- `bin/bodas-infrastructure-iac.ts` — summary shows CREATE/IMPORT; exports `WEBHOOK_PARAMETER_NAME`.
- `.env.example` — Phase 3 blocks (CREATE_COGNITO + WEBHOOK_PARAMETER_NAME); Secrets Manager vars removed.
- `doc/PHASES_PLAN.md`, `doc/PROJECT_OVERVIEW_SAA_C03.md` — spec updated to the decisions below; Phase 3 checkbox → `[~]`.

## Key decision

1. **CLI-first for SSM parameters** (no `CREATE_WEBHOOK_SECRET` flag): CloudFormation cannot create SecureStrings; a String-placeholder upgrade causes type drift. The parameter is created once by CLI and only referenced by CDK (lazy ARN — deploy order irrelevant). Rejected: placeholder-String + `--overwrite` upgrade.
2. **`userPoolRemovalPolicy` default → always `RETAIN`**: flipping `CREATE_COGNITO=false` removes the resource from the template; without RETAIN, CFN would delete the pool instead of orphaning it. Env override `COGNITO_USER_POOL_REMOVAL_POLICY=DESTROY` kept for deliberate teardown.

## Verification

- [x] `npm run build`
- [x] `npm run synth` (create mode): 2 Cognito resources, 0 `AWS::SecretsManager::Secret` / `AWS::SSM::Parameter`, outputs `WebhookParameterName`/`Arn` present
- [x] Import-mode synth (`CREATE_COGNITO=false` + test IDs): 0 Cognito resources; `CognitoUserPoolId` output = provided ID
- [x] Negative synth (import mode, no IDs): fails with clear validation error
- [x] Manual: first deploy created pool `us-east-1_bnuHBviNs`; flag flipped; second deploy showed `DELETE_SKIPPED` on the UserPool (orphaned, not deleted) and `describe-user-pool` confirms it alive — the pool is no longer a stack resource, so `cdk destroy` cannot touch it

## Audit findings addressed (if any)

- n/a directly; S5 rotation trade-off recorded in Phase 16.

## Links / references

- `doc/PHASES_PLAN.md` Phase 3 (spec + bootstrap runbook)
- AWS WKLD.03 (startup security baseline); `AWS::SSM::Parameter` docs (no SecureString support in CFN)
- Related: [[2026-07-06-single-domain-and-always-alive-layer]]

## Commit

pending
