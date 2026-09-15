# 2026-09-08 — Guest-to-event participation model

- **Type:** decision
- **Phase:** n/a
- **Components:** docs, identity

## What changed

Documented the planned `event_participants` relationship between users and events and the expected post-login routing behavior for Cognito guests and administrators.

## Why

The implemented schema can associate a user with an event only through an uploaded photo. That is insufficient for a registered guest who has joined an event but has not uploaded anything, and it makes a deterministic redirect from the shared login page impossible.

## Files touched

- `doc/PROJECT_OVERVIEW_SAA_C03.md` — distinguishes the four implemented tables from the planned guest membership model.
- `../bodas-backend-core/SistemadeFotosdeBodaconIA_Google_Gemini.md` — records the logical fields, identity merge, and routing behavior in the original system design.

## Key decision

Use a many-to-many `event_participants` relationship with unique `(event_id, user_id)` membership. Keep `guestUuid` in `user_devices` instead of duplicating it in the participation table. Cognito groups remain responsible for authorization; event participation only determines event access and redirect destinations. Inferring membership from `photos` was rejected because users can join before uploading and can attend multiple events.

## Verification

- [x] Documentation reviewed for current-versus-planned wording.
- [x] No database migration, backend code, frontend code, or AWS resource was changed.

## Audit findings addressed (if any)

- None. The existing RBAC and organizer-ownership gaps remain open.

## Links / references

- `doc/PROJECT_OVERVIEW_SAA_C03.md`, Backend persistence section.
- `../bodas-backend-core/SistemadeFotosdeBodaconIA_Google_Gemini.md`, database design section.

## Commit

pending
