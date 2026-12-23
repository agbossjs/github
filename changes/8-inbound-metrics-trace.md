---
section: Added
issue: 8
---

**The webhook reports every delivery and continues the caller's trace** (agbossjs/github#8, agbossjs/agboss#1612, #1611, #1628): `GitHubWebhook` tells the application's meter of each delivery once through `reportChannelInbound` (`accepted`, `duplicate`, `ignored`, `unauthorized` or `failed`, with the seconds it took — never a payload, a delivery id or a person; the channel's name is the new `channel` setting, default `"github"`), and a `traceparent` / `tracestate` request header (GitHub sends none; a proxy or collector may) is handed to `app.enqueueResume` as `traceContext`, so the resume joins that trace. The poll is outbound and reports nothing.
