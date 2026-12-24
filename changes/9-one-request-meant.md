---
section: Security
issue: 9
---

**A comment that names no request is an answer only when one request can be meant** (agbossjs/github#9, agbossjs/agboss#1628):

- It answered the request of the nearest card. Somebody who read one request and wrote "/approve" while the next card was posted approved the next one unseen. Now nothing is recorded when another request on the thread is open, or was still open when the newest open one was asked. The person is asked to name the request: `/approve <id>`, with the id on its card.
- An answer that arrives after its request closed and the next one was asked still goes to the next one, when that is the only one that was open. Name the request where steps follow each other quickly.
- By polling such a comment is not offered, and the channel's `Logger` gets the warning `github.answer-unclear` once for a pause. Nobody is told on the thread, because a poll only reads.
- A card keeps, in a hidden line, when its request closed.
- A repository `resolveTenantId` names no tenant for has no request: a comment there is acknowledged, and `onError` hears of it once. It was a failure, and the person read that the answer might have been saved.
