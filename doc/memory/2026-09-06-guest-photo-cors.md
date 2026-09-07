# 2026-09-06 — Guest photo upload CORS

- **Type:** decision
- **Phase:** n/a
- **Components:** storage | config

## What changed
The default S3 CORS origins now match the Vite development server at `http://localhost:5173` and the production site at `https://bodas.pelsmi.website`.

## Why
Guest browsers upload photos directly to the private S3 bucket through presigned PUT URLs, so the bucket must allow the actual frontend origin.

## Files touched
- `.env.example` — documents the development origin and production override.
- `lib/config.ts` — changes the fallback CORS origin.

## Key decision
Keep the bucket private and use explicit origins instead of wildcard CORS.

## Verification
- [x] `npm run build`
- [x] `npm run synth`
- [x] Imported bucket CORS updated and read back with AWS CLI using profile `bodas-dev`.
- [x] `npm run diff -- --profile bodas-dev` completed; the destroyed ephemeral stack appears as a full create and was not deployed.

## Audit findings addressed (if any)
- None.

## Links / references
- `lib/constructs/storage.ts`

## Commit
pending
