---
section: Breaking
issue: 8
---

**The webhook listener is mounted by `@agboss/core/http` as it is** (agbossjs/github#8, agbossjs/agboss#1617, #1628): `githubWebhookListener` returns `{ kind: "node-http", handle, settled }`, so an application served by the core's HTTP adapter lists it in `webhooks` with no wrapper. `handler` is now `handle`. `settled()` covers the work that outlives its answer, a message to a person included, and the adapter's drain waits for it.
