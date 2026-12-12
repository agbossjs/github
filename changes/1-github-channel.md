---
section: Added
issue: 1
---

**`@agboss/github`: Issues and Pull Requests as a pause channel** (agbossjs/github#1): `GitHubChannel` posts a
structured card per pause and keeps it true once per `deliveryId`; `githubWebhookListener` takes signed
`X-Hub-Signature-256` comments (constant-time, raw bytes, replays refused by delivery id); `poll` answers the same pause
behind NAT through the read-only `GitHubReadPort`, with conditional (`ETag`) reads and the commenter as the verified actor.
Zero SDK dependencies.
