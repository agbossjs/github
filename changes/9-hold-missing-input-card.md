---
section: Fixed
issue: 9
---

**The card for a missing input asks for a value, and every card fits a comment** (agbossjs/github#9, agbossjs/agboss#1571, #1628): the ask of the core's `HoldMissingInputTask` has one line per missing field and says how to answer, in place of its JSON and of `/approve` and `/reject`, which could never answer it. A tool call's summary and the mentions are cut too (a card over GitHub's 65,536 characters was refused, so the pause was never asked), and a cut says how much it leaves out. The tests answer the ask by the poll and by the webhook against a fake application.
