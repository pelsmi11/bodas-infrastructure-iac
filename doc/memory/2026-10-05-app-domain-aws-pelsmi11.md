# 2026-10-05 — App domain is bodas.aws.pelsmi11.website (imported Route 53 zone)

- **Type:** decision
- **Phase:** Phase 7 (also affects Phases 5, 6, 8)
- **Components:** config | docs

## What changed
The single app hostname is now `bodas.aws.pelsmi11.website` (frontend at `/`, API at `/api/*`), replacing the never-owned `bodas.pelsmi.website`. Phase 7 now imports the existing Route 53 zone instead of creating one.

## Why
The real domain is `pelsmi11.website`, hosted on Cloudflare. A public Route 53 zone `aws.pelsmi11.website` (`Z067826628UTVN6I1J91K`) already exists and Cloudflare already delegates `aws.` to it (verified with public DNS on 2026-10-05). The old name could never validate an ACM cert.

## Files touched
- `lib/config.ts`, `.env.example`, `README.MD` — default S3 CORS origin
- `doc/PHASES_PLAN.md` — Phase 7 rewritten (import zone, no NS change); domain renamed in Phases 5, 6, 8
- `doc/PROJECT_OVERVIEW_SAA_C03.md` — DNS strategy, TLS, troubleshooting, roadmap
- Outside this repo: backend `application.yml` + `.env.example` CORS default; workers `samconfig.toml` prod `WebhookUrl` + `AGENTS.md`

## Key decision
Keep the root domain on Cloudflare and delegate only `aws.` to Route 53 (rejected: moving the parent's nameservers to Route 53 — breaks existing Cloudflare records and isn't needed). CDK uses `HostedZone.fromHostedZoneAttributes`; the zone is never created or deleted by a stack.

## Verification
- [x] `npm run build`
- [ ] `npm run synth`
- [x] other: `nslookup -type=NS aws.pelsmi11.website 8.8.8.8` returns the 4 awsdns servers

## Links / references
- `doc/PHASES_PLAN.md` Phase 7

## Commit
pending
