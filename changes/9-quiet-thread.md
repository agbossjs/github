---
section: Changed
issue: 9
---

**People can talk on the thread of a card without an answer from the bot** (agbossjs/github#9, agbossjs/agboss#1628): free text that is not taken as an answer gets a public comment only when it was clearly meant for the bot: it quotes the card, names the request id or mentions the bot. A mention is known when the new option `botLogin` (`my-app[bot]`) is given to `githubWebhookListener` or `GitHubWebhook`. Any other comment is still offered as an answer and is passed over in silence when it is not one, also when it could not be recorded (a `500`, told to `onError`). A command is always answered. A pause that is already answered now ends as `already-answered` (it was `closed`) and is a `duplicate` in the inbound metric (it was `ignored`), as in the other channels.
