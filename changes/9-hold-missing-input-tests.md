---
section: Changed
issue: 9
---

**The ask for a missing input is tested end to end** (agbossjs/github#9, agbossjs/agboss#1571, #1628): a channel of the core's `HoldMissingInputTask` renders the node and every expected field (slot, shape, producers) in its card, and a person's free-text answer resolves the pause on both inbound paths — `poll` offers it as a reply, the webhook resumes with it — for the pause's interpreter to read. No change to the package.
