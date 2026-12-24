---
section: Security
issue: 8
---

**A comment that names no request answers the nearest card above it, open or closed, and never a second request** (agbossjs/github#8, agbossjs/agboss#1628):

- It answered the newest open card. A comment delivered again after its request was closed, or written a moment after it expired, therefore approved an older request on the same thread. 0.1.3 has this defect: do not use "Redeliver" there on a thread with more than one request.
- `reader` is a new required option of the webhook (`app.resolve(GitHubReadPort)`): the thread shows which card is the nearest, and a comment is a card only when its request recorded that very comment, so nobody can forge one. When the request cannot be told, nothing is recorded and a command is asked to name its request.
- The request a comment was given to is kept for seven days in the application's `RateLimitRepository`.
- A command whose line ends in CR LF, as GitHub's web form writes it, is a command again; it was read as free text.
- A comment that a GitHub App wrote with a person's token is ignored.
- A comment that came before its request's card was stored is not remembered as handled, so a redelivery is taken.
