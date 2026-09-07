# 2026-09-06 — Cognito App Client always-alive deployment

- **Type:** deploy
- **Phase:** Phase 3
- **Components:** identity | config | stack | bin | docs

## What changed
Deployed the full development stack against the existing Cognito User Pool, created the `bodas-app-client`, and then redeployed with the client imported by ID. CloudFormation retained the client (`DELETE_SKIPPED`), so future stack deletion will not remove it.

## Why
The hobby environment is created on weekends and destroyed afterward to minimize cost, while the free-tier Cognito identity configuration must remain stable across ephemeral deployments.

## Files touched
- `lib/constructs/identity.ts` — supports independent User Pool and App Client create/import lifecycles.
- `lib/config.ts` — adds and validates `CREATE_COGNITO_CLIENT`.
- `lib/bodas-infrastructure-iac-stack.ts` — passes the independent client lifecycle setting.
- `bin/bodas-infrastructure-iac.ts` — reports pool and client lifecycle modes separately.
- `.env.example` — documents the bootstrap and always-alive settings.
- `doc/PHASES_PLAN.md` — documents the always-alive App Client workflow.
- `doc/PROJECT_OVERVIEW_SAA_C03.md` — documents the Cognito lifecycle boundary.

## Key decision
Create the App Client once with a retain policy, then import it by ID. Keeping it permanently managed by the ephemeral stack was rejected because `cdk destroy` would otherwise couple its lifecycle to weekend infrastructure.

## Verification
- [x] `npm run build`
- [x] `npx cdk synth --strict --profile bodas-dev`
- [x] `npx cdk diff --profile bodas-dev`
- [x] Initial `npx cdk deploy --profile bodas-dev --require-approval never`
- [x] Import-mode redeploy completed with `DELETE_SKIPPED` for the App Client
- [x] CloudFormation stack status is `UPDATE_COMPLETE`
- [x] Cognito `describe-user-pool-client` confirms client `7734ugoeartjh2utl1tc350div` in pool `us-east-1_bnuHBviNs`
- [x] Deployed CloudFormation template contains no Cognito resources

## Links / references
- `doc/PHASES_PLAN.md` — Phase 3 always-alive identity workflow.
- `doc/PROJECT_OVERVIEW_SAA_C03.md` — identity lifecycle boundary.

## Commit
pending
