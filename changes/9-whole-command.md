---
section: Security
issue: 9
---

**A command counts only when it is the whole comment** (agbossjs/github#9, agbossjs/agboss#1628): `/approve` was read from the first line and the lines below it were dropped, so "/approve" followed by "No wait, do not pay" approved the request. A comment with anything more than the command and its reason (text, a quote, a code block, a second command, the old message below an answer by e-mail) now answers nothing, and its writer is told to send the command alone. The poll also stops offering what that person wrote before it. An id among a command's words that is not the nearest request's makes the comment answer neither. Text on both sides of an HTML quote or code block is no longer joined (`ORD-1<pre>…</pre>7` was read as `ORD-17`).
