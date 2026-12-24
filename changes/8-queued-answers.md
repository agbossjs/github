---
section: Breaking
issue: 8
---

**The webhook records an answer for a worker, answers only its own channel's pauses, and tells a person why an answer was not taken** (agbossjs/github#8, agbossjs/agboss#1628):

- Answers go through `app.enqueueResume` and are acknowledged when they are durable; an instance that runs work continues the run. The webhook throws at its start on an application without it (`@agboss/core` before 0.1.4); there is no fallback to `app.resume`. The word for a recorded answer is `recorded` (it was `resumed`).
- `writer` is a new required option (`app.resolve(GitHubWritePort)`): a person who may not answer, or whose answer is closed off, unreadable or not one the pause takes, is told so in a comment on the thread, and so is one whose answer could not be recorded.
- What no redelivery can mend is acknowledged with `200` or `202`: it was a `404`, `409` or `422`, and a `500` when the pause has no interpreter or the decision is not valid. A person who may not answer still gets a `403`.
- With `channel` given, a command that names a pause of another channel answers nothing; only the lookup by position was bound to it. Nothing is answered either when two open pauses claim the newest card, or when the open pauses are too many to read.
- The channel's own cards and comments answer nothing. Written with a personal token they come back as a person's, so a second card on a thread was offered to the first pause as a reply.
- A second copy of a delivery in flight ends as the first does; it was refused before the outcome was known.
