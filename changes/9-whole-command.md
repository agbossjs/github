---
section: Security
issue: 9
---

**A command counts only when it is the whole comment** (agbossjs/github#9, agbossjs/agboss#1628): `/approve` was read from the first line and the lines below it were dropped, so "/approve" followed by "No wait, do not pay" approved the request. A comment with more text than the command and its reason, or with a second command, now goes to the core whole, as words. An id among a command's words that is not the nearest request's makes the comment answer neither. Text on both sides of an HTML quote or code block is no longer joined (`ORD-1<pre>…</pre>7` was read as `ORD-17`).
