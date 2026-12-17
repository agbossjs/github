# Changelog

## [0.1.3] — 2026-12-17

### Changed

- **`@agboss/github`: notices edit the card by the event's `externalRef`** (agbossjs/agboss#1565, agbossjs/github#1): any
  instance finds the card from `event.externalRef` alone (no `issueOf`, no marker search on the thread); a pause with no
  `externalRef` is a no-op, logged when the channel is given a `Logger` and a `Clock`. The comment must open with the pause's own marker
  or nothing is written. Tests use the core's `FakeTransportApp`, `testSecret` and the new contract cases (binding check,
  another pod, no ref).

### Added

- **`@agboss/github`: Issues and Pull Requests as a pause channel** (agbossjs/github#1): `GitHubChannel` posts a
  structured card per pause and keeps it true once per `deliveryId`; `githubWebhookListener` takes signed
  `X-Hub-Signature-256` comments (constant-time, raw bytes, replays refused by delivery id); `poll` answers the same pause
  behind NAT through the read-only `GitHubReadPort`, with conditional (`ETag`) reads and the commenter as the verified actor.
  Zero SDK dependencies.
- **CI and the release workflow** (agbossjs/github#4, agbossjs/agboss#1535): `ci.yml` runs the check (root, format, suppressions, lint,
  types, knip, the tests) and the two mutation shards incrementally; `mutation-nightly.yml` runs both cold. `release.yml`
  publishes `@agboss/github` on a tag `github-vX.Y.Z` with the `NPM_TOKEN` secret of the `npm` environment and the npm
  provenance, after the release plan (the tag is the version, the core it is tested on is on npm and is the peer) and a
  green CI on that exact commit; pull requests that touch it run `npm publish --dry-run`. The package is publishable (no
  `private`), ships its `NOTICE`, names `@agboss/core` `^0.1.3` as its peer and installs the core from the registry
  (`package-lock.json`).
