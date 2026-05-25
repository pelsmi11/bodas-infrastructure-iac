# AGENTS.md

## Repository Overview

Single-stack AWS CDK v2 TypeScript project that provisions infrastructure for a wedding photo system with AI moderation.

## Key Commands

```bash
npm install          # Install deps (also loads dotenv for local .env)
npm run build        # TypeScript compile (tsc --noEmit)
npm run synth        # Generate CloudFormation template (cdk synth)
npm run diff         # Compare local stack against deployed
npx cdk deploy       # Deploy stack
npx cdk destroy      # Delete stack (S3 bucket is RETAINed)
```

## Project Structure

- `bin/bodas-infrastructure-iac.ts` — CDK app entry point
- `lib/bodas-infrastructure-iac-stack.ts` — All AWS resources (Cognito, S3, VPC, Redis, EC2, Secrets)
- `lib/config.ts` — Environment variable config parser (reads `.env` via dotenv)

## Important Quirks

- Entry point does `import "dotenv/config"` — `.env` must exist for local execution
- CDK context for availability zones is set dynamically: `app.node.setContext(...)`
- S3 bucket uses `RemovalPolicy.RETAIN` — won't be deleted on `cdk destroy`
- VPC is only created if `VPC_AVAILABILITY_ZONES` is not set; otherwise it uses provided zones

## Config Files

- `.env` (not committed) — deployment variables
- `.env.example` — template for `.env`
- `cdk.json` — app command and stackRelativeExports context
- `tsconfig.json` — strict mode enabled

## What This Repo Does NOT Include

No CI/CD, no tests, no linters, no formatters. This is pure IaC.