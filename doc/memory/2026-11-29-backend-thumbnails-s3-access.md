# 2026-11-29 — Backend task role can read/write photo thumbnails

- **Type:** fix
- **Phase:** Phase 5
- **Components:** security

## What changed
`BackendTaskRole` now allows `s3:PutObject`/`s3:GetObject` on `thumbnails/*` in addition to `uploads/*`.

## Why
The backend generates a 1080px display JPEG under `thumbnails/<upload key>.jpg` when a photo is approved, and the live wall serves it through a presigned GET. With access scoped to `uploads/*` only, thumbnail writes fail (the wall silently falls back to the original) and any thumbnail URL would return 403.

## Files touched
- `lib/constructs/backend-task-role.ts` — second resource on the S3 statement
- `test/backend-task-role.test.ts` — asserts both prefixes

## Key decision
Separate `thumbnails/` prefix instead of storing thumbnails under `uploads/`: the moderation EventBridge rule (workers repo) now filters on `uploads/`, so thumbnails never trigger moderation. Rejected a bucket-wide grant to keep least privilege.

## Verification
- [x] `npm run build`
- [x] `npm test` (42 passed)
- [ ] `npm run up` and approve a photo in AWS
