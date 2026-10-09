# AGENTS.md

## Repository Overview

Single-stack AWS CDK v2 TypeScript project that provisions infrastructure for a wedding photo system with AI moderation.

## Key Commands

```bash
npm install          # Install deps (also loads dotenv for local .env)
npm run build        # TypeScript compile (tsc --noEmit)
npm run synth        # Generate CloudFormation template (cdk synth)
npm run diff         # Compare local stack against deployed
npm test             # Jest + aws-cdk-lib/assertions (test/*.test.ts, constructs synthesized in isolation, no .env needed)
npx cdk deploy       # Deploy stack
npx cdk destroy      # Delete stack (S3 bucket is RETAINed)
```

## Project Structure

- `bin/bodas-infrastructure-iac.ts` — CDK app entry point (imports dotenv/config)
- `lib/bodas-infrastructure-iac-stack.ts` — Single CDK stack, instantiates all 6 constructs + CfnOutputs
- `lib/config.ts` — `getAppConfig()` reads `.env` via dotenv, returns typed `AppConfig`
- `lib/constructs/` — 7 constructs: networking, cache, storage, security, identity, ssm-tunnel, backend-task-role
- `doc/memory/` — Progressive memory (INDEX.md, TEMPLATE.md, dated entries)
- `.opencode/skills/learning-saa-c03/` — SAA-C03 study assistant skill

## Important Quirks

- Entry point does `import "dotenv/config"` — `.env` must exist for local execution
- CDK context for availability zones is set dynamically: `app.node.setContext(...)`
- S3 bucket uses `RemovalPolicy.RETAIN` — won't be deleted on `cdk destroy`
- VPC is only created if `VPC_AVAILABILITY_ZONES` is not set; otherwise it uses provided zones
- Dev mode: `DEV_MODE=true` sets ephemeral policies (DESTROY + autoDeleteObjects), `false` sets persistent (RETAIN)
- Storage supports create/import: `CREATE_PHOTOS_BUCKET=false` + `PHOTOS_BUCKET_NAME=xxx` imports an existing bucket

## Config Files

- `.env` (not committed) — deployment variables
- `.env.example` — template for `.env`
- `cdk.json` — app command and `@aws-cdk/core:stackRelativeExports: true` context
- `tsconfig.json` — strict mode enabled, but `noUnusedLocals`/`noUnusedParameters` are false (unused vars are OK)

## What This Repo Does NOT Include

No CI/CD, no linters, no formatters. Tests exist only for constructs with logic worth asserting (IAM scope); test files import from `@jest/globals` because tsconfig restricts `types` to `node`.

---

## Language Convention

All content in this repository MUST be written in **English**. This applies to:

- **Documentation** (`doc/**/*.md`, `README.MD`, `AGENTS.md` itself).
- **Code comments** (inline `//` and `/* */`, JSDoc).
- **Code itself** (identifiers, variable names, type names, string literals, log messages, error messages, CDK `description:` fields).

**Exemptions:** free-form text inside string literals that is user-facing UI copy (e.g., a Spanish wedding message inside a Lambda) may stay in the target audience language — but code structure, logs, errors, and CDK resource descriptions stay English. When in doubt: English.

This rule applies to **new work going forward**. Pre-existing Spanish strings in constructs and the bin entry point are left untouched unless the surrounding code is being modified.

---

## Memory Protocol

This project uses a progressive memory system so context survives across sessions and is shared via git. Use the global `/memory` command (or this protocol auto-applied) to record important changes.

**When to write a memory entry** (auto, on completion of the task):

- A new construct or AWS resource is added/removed
- A bug is fixed (especially if it took >2 iterations)
- An architecture or config decision is made (even if later reversed)
- A phase in `doc/PHASES_PLAN.md` changes status
- A deploy or manual AWS operation succeeds or fails
- An audit finding (S1..S6, R1..R4, C1..C4, P1..P2, L1..L2) is addressed

**How to write a memory entry**:

1. Create `doc/memory/YYYY-MM-DD-{short-slug}.md` from `doc/memory/TEMPLATE.md`.
2. Prepend a one-line link to the new entry in `doc/memory/INDEX.md` (newest first).
3. Commit the entry together with (or right after) the code change.

**Skip** trivial edits (typos, formatting, a single-line tweak). When unsure, write one — memory is cheap, lost context is expensive.

The global `/memory` command lives at `~/.config/opencode/commands/memory.md` and auto-discovers the memory directory (`doc/memory/`, `docs/memory/`, `memory/`, `.memory/`). The `/recall` command loads prior memory at session start.