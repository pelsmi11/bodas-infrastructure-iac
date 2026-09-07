# Memory entry template

Copy this file to `YYYY-MM-DD-{short-slug}.md` and fill it in. Keep entries terse — they are pointers to the canonical doc, not duplicates of it.

---
# {YYYY-MM-DD} — {short title}

- **Type:** feature | fix | refactor | decision | deploy | audit
- **Phase:** Phase X (or "n/a")
- **Components:** networking | cache | storage | security | identity | ssm-tunnel | config | stack | bin | docs

## What changed
{1-3 sentences — the minimal "what".}

## Why
{the problem, motivation, or driver.}

## Files touched
- `path/to/file.ts` — {what}
- `doc/PHASES_PLAN.md` — {what section}

## Key decision
{the chosen option AND the alternative(s) rejected, with the reason. Skip if trivial.}

## Verification
- [ ] `npm run build`
- [ ] `npm run synth`
- [ ] other: {manual check, deploy, etc.}

## Audit findings addressed (if any)
- {S1, R3, ...} — {how this entry closes the gap}

## Links / references
- {canonical doc sections, AWS doc URLs, SAA-C03 task, WA BP}

## Commit
{sha, or "pending"}
