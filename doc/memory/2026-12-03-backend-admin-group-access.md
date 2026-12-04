# 2026-12-03 — Backend task role can manage the Cognito ADMIN group

- **Type:** feature
- **Phase:** n/a
- **Components:** identity | stack

## What changed
`BackendTaskRole` gained `cognito-idp:ListUsers`, `ListUsersInGroup`, `AdminAddUserToGroup` and `AdminRemoveUserFromGroup` on the app user pool only.

## Why
The admin panel lists, adds and removes team admins.

## Files touched
- `lib/constructs/backend-task-role.ts` — Cognito statement, `userPoolId` prop
- `lib/bodas-infrastructure-iac-stack.ts` — role created after `Identity`
- `test/backend-task-role.test.ts`

## Key decision
IAM cannot scope these actions to one group, so the restriction to `ADMIN` is enforced by the backend.

## Verification
- [x] `npm run build`
- [x] `npm test`
- [ ] deploy

## Commit
pending
