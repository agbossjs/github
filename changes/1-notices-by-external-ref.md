---
section: Changed
issue: 1
---

**`@agboss/github`: notices edit the card by the event's `externalRef`** (agbossjs/agboss#1565, agbossjs/github#1): any
instance finds the card from `event.externalRef` alone (no `issueOf`, no marker search on the thread); a pause with no
`externalRef` is a no-op, logged when the channel is given a `Logger` and a `Clock`. The comment must open with the pause's own marker
or nothing is written. Tests use the core's `FakeTransportApp`, `testSecret` and the new contract cases (binding check,
another pod, no ref).
