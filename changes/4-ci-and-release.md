---
section: Added
issue: 4
---

**CI and the release workflow** (agbossjs/github#4, agbossjs/agboss#1535): `ci.yml` runs the check (root, format, suppressions, lint,
types, knip, the tests) and the two mutation shards incrementally; `mutation-nightly.yml` runs both cold. `release.yml`
publishes `@agboss/github` on a tag `github-vX.Y.Z` with the `NPM_TOKEN` secret of the `npm` environment and the npm
provenance, after the release plan (the tag is the version, the core it is tested on is on npm and is the peer) and a
green CI on that exact commit; pull requests that touch it run `npm publish --dry-run`. The package is publishable (no
`private`), ships its `NOTICE`, names `@agboss/core` `^0.1.3` as its peer and installs the core from the registry
(`package-lock.json`).
