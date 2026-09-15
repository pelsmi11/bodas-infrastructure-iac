# 2026-09-14 — Persistent BodasIdentityStack (import-gated Cognito ownership)

- **Type:** decision + feature (in-progress; import still pending)
- **Phase:** Spec 001-unified-auth-access — T002/T003/T004/T005/T012 (Phase 1 IaC)
- **Components:** identity | stack | bin | docs

## What changed

Added a new persistent `BodasIdentityStack` (L1 constructs only) that will own the
pre-existing Cognito User Pool and App Client via the gated `cdk import`, registered
in the existing CDK app entrypoint. The ephemeral stack code is untouched (its
reference swap is T008). `.env.example` documentation updated.

## Why

FR-021/FR-023 (spec 001): identity resources must have exactly one lifecycle owner
(Constitution III) and must be protected from replacement during ephemeral cycles
(Constitution IV). T001 evidence proved both resources are unmanaged (not owned by
any stack) and that the ephemeral environment is ABSENT (`BodasInfrastructureIacStack`
= `REVIEW_IN_PROGRESS` with zero resources; baseline `cdk diff` = 33 resources +
13 outputs as complete-creation additions).

## Files touched

- `lib/bodas-identity-stack.ts` — NEW persistent stack: `CfnUserPool` + `CfnUserPoolClient` modeled 1:1 from T001 (L1 constructs, no L2 defaults), both `DeletionPolicy: Retain` + `UpdateReplacePolicy: Retain`, stack-level `terminationProtection: true`, outputs `CognitoUserPoolId`/`CognitoUserPoolClientId`/`CognitoIssuerUri`. `PreventUserExistenceErrors` intentionally NOT set (T009). No groups/users/Identity Pool/OAuth modeled.
- `bin/bodas-infrastructure-iac.ts` — registers `BodasIdentityStack` (same CDK app; no separate bin).
- `.env.example` — documentation comment only (no real values).
- `doc/memory/INDEX.md` — prepended link (existing entries preserved).

## Key decision

**L1 constructs (`CfnUserPool`/`CfnUserPoolClient`) instead of L2 `UserPool`/`UserPoolClient`**: import exactness beats convenience — L2 injects defaults (e.g., account-recovery presets, sign-in alias handling) that the real resource does not have; the import change set must match live configuration 1:1. Rejected alternative: keep external references forever (no drift detection on the client, setting managed by CLI) — superseded by the officially supported `cdk import` (both types importable; drift detection: UserPool NO, UserPoolClient YES).

Modeled 1:1 (from T001, incl. the 2026-09-14 supplemental read-only re-query):
- Pool: name `bodas-user-pool`, `UsernameAttributes: [email]`, `AutoVerifiedAttributes: [email]`, MFA OFF, password policy (8 / U+L+N+S / temp 7d), `SignInPolicy [PASSWORD]`, recovery `[verified_phone_number p1, verified_email p2]`, `EmailConfiguration COGNITO_DEFAULT`, `VerificationMessageTemplate CONFIRM_WITH_CODE` (default messages not overridden), `AdminCreateUserConfig { AllowAdminCreateUserOnly: false, UnusedAccountValidityDays: 7 }`, `DeletionProtection: INACTIVE` (real value, no change). Unconfigured/null properties intentionally omitted: SmsConfiguration, DeviceConfiguration, UserPoolAddOns, LambdaConfig, UsernameConfiguration.
- Client: `bodas-app-client`, **no client secret** (`GenerateSecret: false`), auth flows `[USER_SRP, USER_PASSWORD, REFRESH_TOKEN]`, provider `COGNITO`, refresh 30 days (access/ID + units unconfigured → omitted), `EnableTokenRevocation: true`, **no OAuth/Hosted UI properties** (disabled in real resource), `PreventUserExistenceErrors` NOT set.
- The CDK synthesizer adds `AWS::CDK::Metadata` (bookkeeping, not an application resource).

## Verification

- [x] `npm run build` — exit 0 (tsc --noEmit)
- [x] `npm run synth` — exit 0; `cdk.out/BodasIdentityStack.template.json` contains exactly `BodasUserPool` + `BodasAppClient` (both `DeletionPolicy: Retain` + `UpdateReplacePolicy: Retain`; zero Cognito types in the ephemeral template)
- [x] Ephemeral template identical to T001 baseline: 33 application resources + 13 outputs, same logical IDs, none missing, none added
- [ ] other: T006 gated `cdk import` (HARD STOP — requires explicit user confirmation); post-import `describe-stacks` must show `TerminationProtection: true` (termination protection is applied by the CDK CLI from the cloud-assembly manifest, not visible as a template property)

## Runbook — remaining Phase-1 steps (T006–T011)

1. **T006 — HARD STOP**: official `cdk import` of `BodasIdentityStack` ONLY after explicit user confirmation: generate resource mapping → create import change set **without executing** → review it contains ONLY the two imports (Pool + App Client; reject any Update/Delete/Replacement) → execute → verify `IMPORT_COMPLETE`, Retain policies, termination protection, normalized semantic comparison vs the T001 inventory, identity-stack `cdk diff` clean, ephemeral template unchanged (stack still ABSENT). **The three explicit exports (`BodasIdentityStack:CognitoUserPoolId`, `BodasIdentityStack:CognitoUserPoolClientId`, `BodasIdentityStack:CognitoIssuerUri`) are part of this initial imported template** (stable names, not Ref/GetAtt-derived); the import change set review must include them. If live config cannot be modeled exactly or non-import actions appear → STOP, mark Constitution Check IV **BLOCKED**, apply fallback (external references + one-time CLI setting update).
2. **T008 — LOCAL-ONLY swap** (NO deploy): change ephemeral stack code to consume the identity stack exports; build + synth + template comparison vs baseline (only semantic difference = Cognito reference mechanism). **T008 only CONSUMES the pre-existing exports; it must NOT add or modify exports in `BodasIdentityStack`.** Do NOT deploy `BodasInfrastructureIacStack` — full environment bring-up is deferred to an explicit user request.
3. **T009 — `BodasIdentityStack`-ONLY deployment**: enable `PreventUserExistenceErrors` via CDK; drift detection on the client before/after; never deploy the ephemeral stack here.
4. **T010 — documental destroy-cycle check**: future teardown must name the stack explicitly (`npx cdk destroy BodasInfrastructureIacStack --profile bodas-dev`); NEVER `cdk destroy --all`; `BodasIdentityStack` never in the ephemeral cycle.
5. Residual known limitation: pool uses email as username → SignUp may reveal a duplicate email even with `PreventUserExistenceErrors` enabled (canonical record: research.md §A of spec 001).

## Amendment — 2026-09-14 (T006/T007 — import executed and fully verified)

**Post-import state (sanitized):**
- Change set `BodasIdentityStack-import-T006-preflight` (`Import` ×2 only; zero other actions) executed after explicit user authorization → stack status `IMPORT_COMPLETE`, then `UPDATE_COMPLETE` after the output-restoring update.
- Physical IDs unchanged and matching T001: `BodasUserPool → us-east-1_bnuHBviNs`, `BodasAppClient → 7734ugoeartjh2utl1tc350div`.
- `DeletionPolicy: Retain` + `UpdateReplacePolicy: Retain` on both resources (verified in the deployed template).
- `EnableTerminationProtection: true` (applied via `aws cloudformation update-termination-protection`; note: manual change-set execution bypasses CDK's automatic protection step — the correct describe key is `EnableTerminationProtection`, not `TerminationProtection`).
- Exports live in `list-exports`: `BodasIdentityStack:CognitoUserPoolId`, `BodasIdentityStack:CognitoUserPoolClientId`, `BodasIdentityStack:CognitoIssuerUri` (values match T001).
- Template diff `--method=template` for `BodasIdentityStack`: **"There were no differences"**.
- Drift detection `ead7e1e0-b068-11f1-ba49-1219ef14098d`: **IN_SYNC**, `DETECTION_COMPLETE`, 0 drifted resources. Per-AWS drift support: `AWS::Cognito::UserPoolClient` drift-checkable (IN_SYNC, `PropertyDifferences: []`); **`AWS::Cognito::UserPool` is NOT drift-checkable** — manual semantic comparison performed instead: **21/21 checks PASS** (name, email-as-username, MFA OFF, auto-verify email, password policy 8/ULNS/7d, SignInPolicy PASSWORD, recovery phone→email, COGNITO_DEFAULT email, CONFIRM_WITH_CODE, public sign-up, 7d unused validity, DeletionProtection INACTIVE, no Lambda triggers; client name/no-secret/flows/refresh 30d/provider/revocation, PreventUserExistenceErrors NOT enabled).
- `PreventUserExistenceErrors`: still **absent** (T009 pending).
- **Ephemeral stack NOT deployed**: `BodasInfrastructureIacStack` still `REVIEW_IN_PROGRESS` with 0 resources.

**Lessons learned (record for future operators):**
1. The import change set template does NOT include stack Outputs — CloudFormation import drops them; the three `Export.Name`s had to be restored with a follow-up update (`cdk deploy BodasIdentityStack`) that changed ONLY Outputs + CDKMetadata and left both Cognito resources intact.
2. Executing the change set manually (AWS CLI) skips CDK-CLI side steps (termination protection) — `update-termination-protection` was required.
3. **Always run CDK from `bodas-infrastructure-iac/` using the project's local version** — an attempt from the repo root made npx install a foreign `cdk@2.1141.0` without `cdk.json`, failing with `--app is required`.

## Amendment 3 — 2026-09-14 (T008 completed — local reference swap, NO deploy)

- `lib/constructs/identity.ts` is now reference-only: consumes `BodasIdentityStack:CognitoUserPoolId/:CognitoUserPoolClientId/:CognitoIssuerUri` via `Fn.importValue` (single reference mechanism; create/import logic removed).
- `lib/config.ts`: all Cognito create/import props and the unused `readRemovalPolicyEnv` helper removed.
- `bin/bodas-infrastructure-iac.ts`: Identity logging block updated (owner stack = BodasIdentityStack; ephemeral consumes exports).
- `.env.example`: Cognito create/import variables marked OBSOLETE (no longer consumed by `lib/config.ts`).
- Template comparison vs T001 baseline: 33/33 logical IDs identical (zero missing, zero extra), 13/13 outputs; the ONLY semantic difference is the Cognito reference mechanism (3 outputs now `Fn::ImportValue` instead of hardcoded env IDs).
- **NO deploy executed** — `BodasInfrastructureIacStack` remains ABSENT (`REVIEW_IN_PROGRESS`, 0 resources); full environment bring-up deferred to an explicit user request.

## Amendment 4 — 2026-09-14 (T010 — documental destroy-cycle check)

- **Verified documentary + template**: `BodasIdentityStack` is not referenced by, and does not depend on, the ephemeral stack (ephemeral consumes only `Fn::ImportValue` of its exports); both identity resources carry Retain + UpdateReplacePolicy Retain; stack has termination protection enabled (see Amendment: T006/T007).
- **Future teardown rule**: always name the stack explicitly — `npx cdk destroy BodasInfrastructureIacStack --profile bodas-dev` (when the user requests teardown). **NEVER `cdk destroy --all`**; `BodasIdentityStack` is never part of the ephemeral cycle. `npx cdk destroy` was NOT executed.

## Amendment — 2026-09-14 (T002/T004/T005 re-verification — exports)

- **Change**: the three `CfnOutput`s in `BodasIdentityStack` now carry explicit, stable `exportName`s: `BodasIdentityStack:CognitoUserPoolId`, `BodasIdentityStack:CognitoUserPoolClientId`, `BodasIdentityStack:CognitoIssuerUri`. Export names are stack-prefixed constants — not derived from Ref/GetAtt of any resource. Output values are unchanged (`Ref BodasUserPool`, `Ref BodasAppClient`, issuer URI built from region + `Ref BodasUserPool`).
- **Re-verification**: `npm run build` exit 0; `npm run synth` exit 0; template inspection: each output contains `"Export": {"Name": "..."}`; application resources still exactly `BodasUserPool` + `BodasAppClient` (both Retain + UpdateReplacePolicy Retain); `PreventUserExistenceErrors` absent; ephemeral template unchanged (33 resources + 13 outputs); `terminationProtection: true` still recorded in the cloud-assembly manifest.
- **Implication for T006/T008**: the exports are part of the template at import time (T006 review must include the three exports); T008 only consumes them.

## Amendment 5 — 2026-09-14 (T009 completed — PreventUserExistenceErrors ENABLED)

- Code change: `BodasAppClient` gained `preventUserExistenceErrors: "ENABLED"` (the ONLY change; verified by pre-deploy template diff: `[~] UserPoolClient` with `[+] PreventUserExistenceErrors`, no other deltas).
- Authorized deployment `npx cdk deploy BodasIdentityStack --profile bodas-dev` → exit 0, `UPDATE_COMPLETE` (1/3 → 3/3; UserPoolClient updated; UserPool untouched).
- Live verification: `describe-user-pool-client` → `PreventUserExistenceErrors: ENABLED`; other settings unchanged (refresh 30d, revocation on); physical IDs intact; stack `UPDATE_COMPLETE` with `EnableTerminationProtection: true`.
- Drift detection (2nd run): **IN_SYNC**, 0 drifted resources (UserPool still not drift-checkable; manual semantic comparison re-confirmed: MFA OFF, DeletionProtection INACTIVE, COGNITO_DEFAULT email, CONFIRM_WITH_CODE).
- Ephemeral stack: still `REVIEW_IN_PROGRESS` with 0 resources — never deployed.
- Constitution Check (plan.md): III/IV fully PASS including the T009 setting gate.

- Spec 001 plan.md (Constitution Check III/IV CONDITIONAL PASS gates), research.md §A (import procedure), `specs/001-unified-auth-access/evidence/t001-cognito-inventory.md`
- https://docs.aws.amazon.com/cdk/v2/guide/resource-import.html · https://docs.aws.amazon.com/AWSCloudFormation/latest/UserGuide/import-resources-manually.html · SAA-C03 Domain 1 Task 1.2 (learning record pending, FR-025)

## Commit

pending (no commit performed)

## Links / references
- Spec 001 plan.md (Constitution Check III/IV), research.md §A
- https://docs.aws.amazon.com/cdk/v2/guide/resource-import.html · https://docs.aws.amazon.com/cognito/latest/developerguide/cognito-user-pool-managing-errors.html
- SAA-C03 Domain 1 Task 1.2 (educational record draft in specs/001-unified-auth-access/learning/, FR-025)
