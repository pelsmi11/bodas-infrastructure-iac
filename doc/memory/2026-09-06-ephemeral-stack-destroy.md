# 2026-09-06 — Ephemeral stack destroyed

- **Type:** deploy
- **Phase:** Phase 3
- **Components:** networking | cache | identity | storage | security | ssm-tunnel

## What changed
Destroyed `BodasInfrastructureIacStack` after the weekend validation run. The ephemeral VPC, NAT Gateway and EIP, ElastiCache Redis cluster, SSM tunnel instance, IAM role, and security groups were deleted.

## Why
The learning environment is intentionally short-lived to minimize AWS charges when it is not being used.

## Files touched
- `doc/memory/2026-09-06-ephemeral-stack-destroy.md` — teardown record and post-destroy verification.
- `doc/memory/INDEX.md` — newest memory entry.

## Key decision
Destroy only the CloudFormation stack after first verifying that the Cognito User Pool, App Client, SSM SecureString, and imported S3 bucket were outside its resource inventory.

## Verification
- [x] `npx cdk destroy BodasInfrastructureIacStack --profile bodas-dev --force`
- [x] CloudFormation stack no longer exists
- [x] VPC `vpc-09ad89856a859a08d` no longer exists
- [x] NAT public IP `54.86.169.185` is released
- [x] ElastiCache cluster `bodas-pubsub-redis` no longer exists
- [x] No non-terminated EC2 instances remain for the stack
- [x] Cognito pool `us-east-1_bnuHBviNs` and client `7734ugoeartjh2utl1tc350div` still exist
- [x] SSM SecureString `/bodas/backend/moderation-webhook` still exists
- [x] S3 bucket `bodas-fotos-storage-872511901456` still exists

## Links / references
- `doc/PHASES_PLAN.md` — Phase 3 always-alive identity and secret boundary.

## Commit
pending
