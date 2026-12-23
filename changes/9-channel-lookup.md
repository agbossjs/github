---
section: Breaking
issue: 9
---

**Comments find their card on an application that masks phones, and a missing input can be answered** (agbossjs/github#9, agbossjs/agboss#1520, #1571, #1628): a pause is looked up with the core's `findChannelPauses`, which gives its card's reference as it was sent. `app.listPauses` masks it by the PII policies, and a comment's id reads like a phone number, so no comment was ever taken there. Migration: `githubWebhookListener` and `GitHubWebhook` need `channel`, the name of the `@Channel` they answer for, because the lookup reads one channel's pauses; give them the application itself, not a wrapper of it; the type `WebhookScope` is gone. The card of `HoldMissingInputTask` tells what each field means and what the core reads as an answer (`expectedReply`), and a comment that cannot be read is answered with it. A test runs the channel, the webhook and a worker on a real application. Needs the core of agbossjs/agboss#1815.
