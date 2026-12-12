# CLAUDE.md — @agboss/github

GitHub Issues and Pull Requests as an AGBoss pause channel (agbossjs/github#1): card, signed webhook, NAT-free poll. Zero SDK.

## Commands

- `npm run check:static` — root allowlist, format, suppressions (budget 0), lint, types, knip.
- `npx vitest run --maxWorkers=2` — the tests: no network beyond a loopback fake of GitHub (`tests/support/fake-github.ts`).
- `MUTATION_SHARD=signature|cursor npm run test:mutation` — Stryker, `--concurrency 2` on a shared machine.
- Dev install while `@agboss/core` 0.1.3 is unpublished: install everything else, then `npm install --no-save <core tarball>`.

## Rules

- Import only `@agboss/core` public entries (never `/internal`; `/testing*` only from tests). Core's limits: 200 lines per
  file, 50 per function, complexity 10; no suppressions, `as any`, `as unknown as`.
- `poll` reads only (`GitHubReadPort`); `send` and the notices write (`GitHubWritePort`). No `#private` methods on
  `GitHubChannel` (the core's unit runner proxies the instance).
- Fail closed: signature over raw bytes first, then delivery id, then the event; an answer is bound to the pause's recorded
  `externalRef` (thread, card above the comment) and to the payload's `sender`. Never log secrets or bodies.
