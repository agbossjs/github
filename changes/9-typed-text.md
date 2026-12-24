---
section: Security
issue: 9
---

**Only what a person typed answers a pause** (agbossjs/github#9, agbossjs/agboss#1628): the card shows a line that would answer it, so a person who quoted the card and asked a question could be taken to have answered with the quoted line. Quoted lines (nested ones and HTML quotes too), code blocks and the mention of the bot a comment opens with are now left out before the comment is read, by the webhook and by the poll. When nothing is left, the comment is no answer. A comment below a quoted card is for that card's request, not for the newest one on the thread. Write a value as plain text: one in a code block is not read.
