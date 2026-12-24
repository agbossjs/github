---
section: Security
issue: 9
---

**Only what a person typed answers a pause** (agbossjs/github#9, agbossjs/agboss#1628): the card shows a line that would answer it, so a person who quoted the card and asked a question could be taken to have answered with the quoted line. Quoted lines (nested ones and HTML quotes too), code blocks and the mention of the bot a comment opens with are now left out before the comment is read, by the webhook and by the poll. A quote or a code block below the words makes the comment no answer. When nothing is left, the comment is no answer. A quote never chooses the request, because a card also shows text from outside, which could carry the id of another request: a comment that quotes another card than the nearest one is recorded for neither, and the person is asked to name the request. The new command `/answer <id> <text>` answers a request that is not the nearest one in words, also with `acceptReplies: false`. Write a value as plain text: one in a code block is not read, and its writer is told so.
