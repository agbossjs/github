---
section: Security
issue: 9
---

**A comment that names no request answers only the first request of its thread** (agbossjs/github#9, agbossjs/agboss#1628):

- **Breaking:** from the second request on an issue or pull request on, an answer must name it: `/approve <id>`, `/reject <id>` or `/answer <id> <your answer>`. The card prints these lines to copy. That holds when the earlier requests are closed too, and there is no option that loosens it.
- A comment without an id answered the request of the nearest card. Somebody who read one request and wrote "/approve" while the next card was posted approved the next one unseen. Now nothing is recorded, and the person is asked to name the request.
- **By polling, nobody is told that such an answer was not taken.** A poll only reads, so the request stays open and waits, until it expires if nobody names it. That happens more often now, because every second or later request of a thread needs its id. The channel's `Logger` gets the warning `github.answer-unclear` once for a pause. Use the webhook where people must be told; agbossjs/agboss#1888 (planned for 0.1.5) will let a poll have them told.
- A repository `resolveTenantId` names no tenant for has no request: a comment there is acknowledged, and `onError` hears of it once. It was a failure, and the person read that the answer might have been saved.
