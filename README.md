# @agboss/github

**Version 0.1.3 · Released 2026-12-17 · Maintained by [Pavel Ravvich](https://github.com/PavelRavvich)** · [What changed in 0.1.3](https://github.com/agbossjs/github/blob/github-v0.1.3/CHANGELOG.md)

## What is @agboss/github?

`@agboss/github` is the GitHub pause channel for [AGBoss](https://github.com/agbossjs/agboss), a typed language for agent harnesses (HarnessDSL) embedded in TypeScript and compiled to LangGraph. When a run reaches a pause (`@ToolApproval` or `@ExternalTask`), the package asks a person on a GitHub Issue or Pull Request with a Markdown card, and the person answers with a comment. It has no GitHub SDK: the REST client is `fetch`, and the GitHub App's JWT is signed with `node:crypto`.

What that gives an application:

- **A card per pause.** One comment holds the question, who it is for and how to answer; it is posted once per pause, however often `send` is retried.
- **Two ways back.** A signed `issue_comment` webhook, or a poll that needs no inbound port.
- **A card that stays true.** Closed, expiring, reassigned and similar notices edit the card, once per delivery.
- **Fail-closed answers.** An answer is bound to the pause's recorded card and to the person GitHub names.

## What is new in @agboss/github 0.1.3?

`@agboss/github` 0.1.3 is the first release of the package: it is not on npm before this version, so there is nothing to upgrade from. It is built against the published `@agboss/core` 0.1.3, and its notices edit the card by the event's `externalRef`. The full list is in the [changelog](https://github.com/agbossjs/github/blob/github-v0.1.3/CHANGELOG.md).

- **Channel and listener:** `GitHubChannel`, `GitHubClient`, `githubWebhookListener` and the read and write ports.
- **Notices by reference:** any instance finds the card from `event.externalRef` alone; a pause with no reference has no card, and its notice does nothing.
- **Peer dependency:** `@agboss/core` `^0.1.3`.

## How do I install @agboss/github?

`@agboss/github` installs from npm next to `@agboss/core`. Version 0.1.3 declares the peer dependency `@agboss/core` `^0.1.3`, has no runtime dependencies, and runs on Node.js 22.16 or newer, as its [`package.json`](https://github.com/agbossjs/github/blob/github-v0.1.3/package.json) states. The package ships `dist`, the README, the `LICENSE` and a `NOTICE` file.

```sh
npm install @agboss/core @agboss/github
```

## How do I declare the channel on an Issue or Pull Request?

A channel extends `GitHubChannel` and says where a pause's question goes with `issueOf`: an owner, a repository and an issue number. A Pull Request is an issue to GitHub's comments API, so the same reference serves both. `@agboss/github` 0.1.3 checks the owner and repository against GitHub's name rules before they reach a URL, and the number must be a positive integer.

```ts
import { Channel, Clock, Logger } from "@agboss/core";
import { days, seconds } from "@agboss/core/units";
import {
  GitHubChannel,
  GitHubReadPort,
  GitHubWritePort,
  type GitHubAsk,
  type GitHubIssueRef,
} from "@agboss/github";
import { RefundTask } from "./refund-task.js"; // your @ExternalTask or @ToolApproval

@Channel({
  name: "refund-github-channel",
  description: "Asks on the refund's GitHub issue",
  target: RefundTask,
  ttl: days(1),
  pollInterval: seconds(30), // answers by polling; at least seconds(5)
  deps: [GitHubWritePort, GitHubReadPort, Logger, Clock], // Logger and Clock are optional
})
export class RefundChannel extends GitHubChannel<RefundTask> {
  protected override issueOf(ask: GitHubAsk<RefundTask>): GitHubIssueRef {
    // read the input as the DTO the workflow sent (with generated flow types, ask.input is already typed)
    const input = ask.input as unknown as { owner: string; repo: string; issue: number };
    return { owner: input.owner, repo: input.repo, number: input.issue };
  }
}
```

- **`Logger` and `Clock`:** list both to have a notice that names no card say so in the log; list neither and it stays silent.
- **Polling:** leave `pollInterval` out and the channel is never polled; the core requires at least `seconds(5)` when it is set.

## How do I give the channel its GitHub credentials?

`GitHubClient` implements both ports, `GitHubReadPort` (`effect: "reads"`, the only one `poll` may call) and `GitHubWritePort` (`effect: "writes-external"`, used by `send` and the notices). List it in the application's `services` and bind `GITHUB_SETTINGS` to a class that reads its secrets from `defineEnv`. The settings take either a personal access token or a GitHub App installation, and an optional `apiUrl`.

```ts
import { Injectable, defineEnv, provide, secret, type InferEnv } from "@agboss/core";
import {
  GITHUB_SETTINGS,
  GitHubClient,
  type GitHubSettings,
} from "@agboss/github";

export const appEnv = defineEnv({
  githubToken: secret("GITHUB_TOKEN"),
  webhookSecret: secret("GITHUB_WEBHOOK_SECRET"),
});

@Injectable({ deps: [appEnv] })
export class Settings implements GitHubSettings {
  readonly auth;
  constructor(env: InferEnv<typeof appEnv>) {
    this.auth = { kind: "token", token: env.githubToken } as const;
  }
}

// in the @Application: services: [GitHubClient, provide(GITHUB_SETTINGS, Settings), RefundChannel]
// a GitHub App instead of a token: { kind: "app", appId, installationId, privateKey: <a secret holding the PEM key> }
```

- **App tokens:** an installation token is asked for with a JWT (RS256, nine minutes), kept until a minute before it ends, and asked for once however many calls need it at the same time.
- **Rejected tokens:** a `401` drops the token and the call is made once more with a fresh one.
- **GitHub Enterprise:** `apiUrl: "https://ghe.example.com/api/v3"`; the URL must be `https`, with no credentials, query or fragment, except `http` to a loopback host.

## How do answers come back?

A pause is answered through one of two modes, and both read a comment with the same rules, so they cannot disagree about the same comment. Either way the channel only says who the person is (`{ id: login }`, taken from GitHub's own fields); whether that person may answer is the core's: when the pause names assignees, only one of them (logins as GitHub spells them) or a member of an assigned team, unless the target's `permitAnswer` decides otherwise. The package never decides that for the application.

### How do I assign a team?

Assign `{ group: "acme/finance" }`, the organisation and the team's slug. The card mentions the team, and at the time of each answer GitHub is asked whether the person is an active member (`GET /orgs/{org}/teams/{slug}/memberships/{login}`). Nothing is remembered between answers, so one who has left the team does not answer. A plain text is always a person: `"acme/finance"` without `{ group }` lets nobody answer.

- **Permission:** the GitHub App needs the organisation permission "Members: read", a classic token `read:org`. When a team was renamed or deleted, or the token cannot see it, nobody of it can answer: by webhook each is told that it could not be checked, and `onError` is told. To tell that from a person who is not in the team, GitHub is then asked for the team too (`GET /orgs/{org}/teams/{slug}`). People the pause names themselves can still answer.
- **Who is heard first:** the rules hear only an `OWNER`, `MEMBER` or `COLLABORATOR` of the repository. GitHub may show a team member whose membership of the organisation is private as `CONTRIBUTOR` or `NONE`; add that to `answerers` in the rules, or such a member is not heard. Do that only when every pause of the channel names who may answer it: a pause that names nobody is then open to strangers.
- **Fails closed:** a lookup that fails, is not permitted or takes over three seconds makes no member. By webhook the person is told that it could not be checked and asked to comment again, and `onError` is told. By polling the comment is offered again at a later poll, and a channel with a `Logger` and a `Clock` in its `deps` logs the warning `github.team-unchecked`, once for a pause and a reason (per process).
- **A pause that names nobody:** everybody the rules hear may answer it. `MEMBER` is any member of the organisation that owns the repository, and `COLLABORATOR` anybody invited to the repository, also with read access only. Only assignees, people or teams, limit it (or the target's `permitAnswer`). That holds between tenants too: tenants whose cards go to one thread share the people who can answer.
- **By polling:** a poll is not told whom the pause is for, so the teams are read from the card. That only says which teams to ask GitHub about: the core compares the confirmed ones with the pause's own, so an edited card can lose an answer and never lets anybody in.
- **An organisation:** the channel verifies none, so an assignee with an `orgId` fails at the ask.

### How does the signed webhook work?

`githubWebhookListener(app, { secret, writer, channel })` returns a listener whose `handle` is for `http.createServer`. It is `{ kind: "node-http", handle, settled }`, the listener `@agboss/core/http` takes in `webhooks`, so an application served by it mounts this one as it is; `settled()` covers the work that outlives its answer, and the drain waits for it. Add an `issue_comment` webhook to the repository (content type JSON) with the same secret. The `X-Hub-Signature-256` header is checked over the raw bytes in constant time before anything else, so nothing of an unsigned request is read, remembered or answered but a `401`.

```ts
import { createServer } from "node:http";
import { createApp } from "@agboss/core";
import { GitHubReadPort, GitHubWritePort, githubWebhookListener } from "@agboss/github";
import { RefundApplication } from "./refund-application.js"; // your @Application

const app = await createApp(RefundApplication);
const listener = githubWebhookListener(app, {
  secret: process.env.GITHUB_WEBHOOK_SECRET ?? "", // a string or a secret, or a list of two while it is rotated; empty is refused
  writer: app.resolve(GitHubWritePort), // comments on the thread when an answer is not taken
  reader: app.resolve(GitHubReadPort), // reads the thread, to find the card a comment with no id is for
  channel: "refund-github-channel", // the @Channel name, required: only pauses asked through it are answered
  botLogin: "my-app[bot]", // the login the channel comments as; with it, a comment that mentions the bot is answered
  base: "/hooks/github", // the one path it serves; default: any
  // allTenants: true, // with a tenantContext: this, or resolveTenantId; with neither the listener does not start
});
createServer(listener.handle).listen(8080);
// on shutdown: await listener.settled() before closing the application
```

| Answer to GitHub | Meaning                                                                                                                                                                                                                                                                                                                                          |
| ---------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `200`            | `recorded` (the answer is durable), `pong` (a `ping` event), `replayed` (a repeated delivery id), or an answer that is not taken: `already-answered`, `closed`, `refused`, `unchecked`, `uninterpretable`, `not-taken`, `on-hold`, `limit-reached`                                                                                               |
| `202`            | the delivery is fine and answers nothing: another event or action, a comment that is no answer, a commenter the rules do not hear, a `sender` who is not the comment's author, no pause for it, no telling which (`unclear`), more than an answer (`more-below`), an answer in a code block (`only-code`), or one taken back since (`withdrawn`) |
| `400`            | no `X-GitHub-Delivery` id (or one over 128 characters), a body that is not JSON, or not shaped as an `issue_comment`                                                                                                                                                                                                                             |
| `401`            | the signature is missing or wrong                                                                                                                                                                                                                                                                                                                |
| `404`            | another path than `base`                                                                                                                                                                                                                                                                                                                         |
| `405`, `413`     | not a `POST`; a body over `maxBodySize` (1 MiB by default)                                                                                                                                                                                                                                                                                       |
| `500`            | the answer could not be recorded or checked, and is less than five minutes old; `onError` is told, and the delivery id is given back so that a redelivery can run                                                                                                                                                                                |

An answer is recorded with `app.enqueueResume`, and GitHub is acknowledged as soon as it is durable: an instance that runs work (`ExecutionRole.All` or `Worker`) continues the run, so an `Ingress` instance can take answers. The listener throws at its start on an instance whose recorded answers nobody would continue (the core's `assertTakesChannelAnswers`); there is no fallback to `app.resume`. Give it the application that `createApp` returned, not an object that wraps it: a comment's pause is found by its card's exact reference with the core's `findChannelPauses`, which works on the instance (`app.listPauses` masks that reference by the application's PII policies, and a comment's id reads like a phone number). Keep at least one instance that runs work, or recorded answers wait for it.

A person whose answer is not taken is told why in a comment on the thread, when the comment was clearly meant for the bot: a command, or free text that quotes the card, names the request id or mentions the bot (`botLogin`). The reason is one of these: the request is already answered or closed, it is on hold, they may not answer it, the text cannot be read (with what the pause waits for, when the core knows it), there is more in the comment than the answer, the answer is in a code block, or the pause does not take that answer. Each reason is said once for a person and a request, and three of them at most (in memory, per process), so that a robot with a person's account and the bot do not answer each other for ever. Any other free text is still read as an answer, and passed over without a public comment when it is not taken, so people can talk on the thread. Quoting only a part of the input is not known for a quote of the card: quote its heading, its `Request id` line or the whole card.

GitHub does not send a failed delivery again by itself, so an answer that failed is never lost in silence. The store may be down, `permitAnswer` or a directory may fail, or during a rolling deployment the pause's channel may be another build's. The delivery gets a `500`, and whoever wrote the comment is told to look at the card before they answer again, plain talk included, once for each person, request and kind of failure until an answer is recorded again (each instance counts for itself). No text says that the answer was not recorded, because a store may fail after its write. A comment that still fails when it is five minutes old (the core's `ANSWER_RETRY_FOR`, by GitHub's own time of it) is let go: a `200` with the word `unconfirmed`, `onError` is told, and its writer reads "We could not confirm your answer. Look at the card before you answer again." You can still press Redeliver for it. When you press Redeliver later, the delivery holds the comment as it was, so one that is more than ten seconds old, or failed here before, is read from GitHub again first: a comment that was deleted or edited meanwhile is not recorded (`withdrawn`). When the store cannot even be asked whether the thread has a request, only a comment clearly meant for the bot is told. Set `rules: { acceptReplies: false }` to take commands only. The channel's own comments never answer.

A delivery id is claimed on arrival and remembered for 24 hours, up to 10,000 ids, as [`github-webhook.ts`](https://github.com/agbossjs/github/blob/github-v0.1.3/src/github-webhook.ts) defines (`LEDGER_AGE_MS`, `LEDGER_SIZE`).

### How does NAT-free polling work?

`poll` reads the thread through the read-only `GitHubReadPort`, so an application behind NAT needs no inbound port. Each listing is conditional: every page is asked with the `ETag` of its last answer, and a `304` costs GitHub no rate-limit point. The pause's `externalRef` (`owner/repo#issue:comment:id`) is the only cursor, so any instance, after any restart, reads the same thread and offers the same comment.

- **Order:** commands come first, oldest first; a free-text reply is offered only as the newest one, so a long conversation costs one reading by the `@ChannelInterpreter` per poll.
- **Refused commenters:** the next poll offers the next candidate, so a comment the core refuses can delay an answer and never hide it.
- **A team GitHub could not be asked about:** the comment is offered as a person of no team, and offered again at a later poll when it was refused for that. A poll tells nobody that a comment was not taken, or why, whatever the reason: use the webhook when people need to know.
- **A comment that may be for another request:** it is never offered, and nobody on the thread is told, because a poll only reads. A channel with a `Logger` and a `Clock` in its `deps` logs the warning `github.answer-unclear` once for a pause (per process). The card asks people to name the request when several are open.
- **One answer:** the core's claim lets one poller in, and the pause is answered once.

## Which comments answer a pause?

A comment answers when a person the rules hear wrote it and it was never edited. It is a command when it opens with `/approve` or `/reject` (blank lines before it are fine), optionally followed by a reason on the same line, and nothing else is there. With anything below it (text, a quote, a code block) or a second command it is no answer, for "/approve" and then "no wait" is no approval, and the person is told to write the command alone. That holds for an answer by e-mail too: delete the old message below it. Any other text is a free-text reply, and goes whole to the pause's `@ChannelInterpreter`; one with a quote or a code block below it is no answer either. The package never takes a value, an id or a yes out of a longer text. Quoted lines (nested ones and HTML quotes too) and code blocks above the answer, and the mention of the bot the comment opens with, are left out, because the card itself shows a line that would answer it. Write a value as plain text: one in a code block is not read, and the person is told so when the comment names the bot or the request, or stands below a card that waits for a value. By polling, a comment that cannot be taken, that is longer than 8,000 characters or that was edited also takes back everything its author wrote before it: "/approve" and then "Thanks all" is an approval, and no longer one when a typo in "Thanks all" was corrected before the next poll. So "/approve" and then a comment with a quote or a code block below its words, or in a code block, is no approval by polling, even when that comment is only talk: write `/approve` again. Nobody is told on the thread. A channel with a `Logger` and a `Clock` in its `deps` logs the warning `github.answer-taken-back` once for a pause (per process), with the pause's id and no text. The defaults live in [`answer-rules.ts`](https://github.com/agbossjs/github/blob/github-v0.1.3/src/answer-rules.ts).

- **Heard:** the author is a `User` (never a bot or an organisation) and its `author_association` is `OWNER`, `MEMBER` or `COLLABORATOR`, as `DEFAULT_ANSWERERS` lists.
- **Never edited:** a comment whose `updated_at` differs from its `created_at` is ignored, because a changed command is not the command that was seen.
- **Length:** a comment with over 8,000 typed characters answers nothing (`MAX_COMMENT_LENGTH`).
- **Which pause:** the one a command names (`/approve <pauseId> reason`, with the id printed on the card), or, for a comment that names none, the one request it can be meant for. A request counts as one it can be meant for when its card is above the comment on the thread and it is open, or was still open when the newest open one was asked: somebody may have read the older card while the newer one was posted. With two or more nothing is recorded, and the person is asked to name the request. No time limit is part of the rule. A command `/answer <pauseId> <text>` gives a request an answer in words, also with `acceptReplies: false`. A quote never chooses a request, because a card also shows text from outside: a comment that quotes another card than that one, or whose command names another request's id among its words, is recorded for neither. When the thread has no open request, a command is told that the nearest one is closed. A comment never falls through from a closed request to an older one. A comment is a card only when its request recorded that very comment: what somebody else writes to look like one neither chooses a request nor hides one. When it cannot be told which request is meant (a card was deleted or edited, two pauses claim it, another channel's card is the nearest, there are more than 1,000 comments to read or more than 20 that pretend to be cards), nothing is recorded, and who wrote a command, quoted a card or mentioned the bot is asked to name the request. (The poll cannot ask: there such a comment answers nothing.)
- **After a move to a new card:** when a request is moved to a new one (a pause that `replaces` another), the old one was open until the new one was asked. Both count, so an answer on that thread must name its request: `/approve <id>`, with the id on the new card. The same holds while a closed request's card was not edited yet, and for the open request of another channel that posts with the same account.
- **What this rule does not see:** a request that closed before the newest one was asked. When Bob approves a request, the workflow asks the next one a second later, and Ann's "/approve" for the first arrives below the second, the second is approved. Write `/approve <id>` where steps follow each other quickly. A card posted by another account (another application or channel) is not seen either: a comment below it with no id goes to this channel's one open request.
- **Whose clock:** the time a request closed and the time the next one was asked are the application's, perhaps of two instances. When their clocks differ, a request that closed just before may count as still open, and answers to the next one must then name it.
- **An account of its own:** give the channel an account (best a GitHub App) that writes nothing else on its threads. A comment of that account that is edited below a card makes answers without an id unclear, because it may have been a card.
- **One comment, one request:** the pause a comment was given to is remembered for seven days in the application's `RateLimitRepository`, so the same comment delivered again never answers a second pause. With the default in-memory repository this holds for one process; use a shared one for several instances and for restarts.
- **Not through an app:** a comment that a GitHub App wrote with a person's token (`performed_via_github_app`) is not that person's answer. A plain personal token leaves no such mark: give the channel a GitHub App of its own, for an agent's tool that comments with the channel's token could write `/approve` itself.
- **Decision:** `rules.decide` maps a command to the target's output; the default is `{ approved, reason? }`, which fits a `@ToolApproval`. Override `answerRules()` on the channel, and pass `rules` to the listener, to map `/approve` onto another target or to narrow who is heard.

## How does the card stay true?

`GitHubChannel` edits the card for every notice: closed, timeout changed, expiring, reassigned, answer not taken and join failed. A notice names its card by the pause's `externalRef` alone (the notice's `event.externalRef`), so any instance applies it and a restart loses nothing. The comment must open with the pause's own marker, or nothing is written.

- **Once per delivery:** the card remembers the last 32 delivery ids in hidden HTML comments, so a redelivered notice edits nothing twice.
- **Closed stays closed:** a late reminder never reopens a closed card.
- **No card, no edit:** a pause with no `externalRef` has none; its notice does nothing, and says so to the `Logger` when a `Logger` and a `Clock` are given.
- **A replaced pause:** a pause that replaces another marks the older card "Replaced by a newer request on this thread."
- **What it shows is as public as the thread:** the card shows the pause's input as the core masked it, so on a public repository everybody can read whatever is not masked.
- **Inert input:** the pause's input is shown in a code fence longer than any backtick run in it, an HTML comment opener in it is broken, input over 20,000 characters is cut and the card says how much is left out, and only well-formed logins and team slugs are mentioned, 50 at most. A reassigned pause mentions its new people and teams.
- **A missing input:** the ask of the core's `HoldMissingInputTask` needs a value, so its card has one line per missing field, with what it means, and says what to write (the core's own `expectedReply`: a plain value, or a JSON object of the missing fields), with no `/approve` or `/reject`. The core reads such a comment without a model.

## What are the limits of @agboss/github?

`@agboss/github` 0.1.3 is deliberately small, and its limits are stated in the code. The ones an operator meets are below; each is a constant in the source, linked from the text.

- **Comments per thread:** a listing reads fewer than 1,000 comments (`MAX_PAGES` of 10 times `PAGE_SIZE` of 100 in [`comment-pages.ts`](https://github.com/agbossjs/github/blob/github-v0.1.3/src/comment-pages.ts)); a thread with more fails closed with `GitHubApiError`.
- **Memory of one process:** delivery ids, and who was told what, are remembered per instance and lost at a restart, so a person may read the same reason twice. No answer is recorded twice for it: across instances the core's one-answer-per-pause rule is the guard.
- **Open pauses per lookup:** a comment with no pause id is matched against at most 20 pages of 100 open pauses, and answers nothing when there are more, unless it names its pause (`MAX_PAGES`, `PAGE_LIMIT` in [`pause-lookup.ts`](https://github.com/agbossjs/github/blob/github-v0.1.3/src/pause-lookup.ts)).
- **Rate limits:** a wait of up to 10 seconds is sat out on the application's clock, at most twice; a longer one is thrown as `GitHubApiError` with its delay for the caller's backoff. Each call has a 30-second deadline.
- **Events:** only `issue_comment` is read; Pull Request review events and review comments are not.

## How does @agboss/github keep secrets safe?

`@agboss/github` keeps secrets, signatures and payload bodies out of its logs, errors and answers. The token is sent only over `https` (plain `http` is accepted for a loopback host, for tests), redirects are not followed so a credential is never forwarded, and the signature is checked over the raw bytes before the body is parsed. The App's private key is read only to sign the JWT.

- **Bound answers:** a comment answers a pause only when the pause's recorded card is on the same thread (compared case-insensitively) and above the comment; a pause with no recorded card is never answered by a webhook.
- **Verified person:** the webhook's `sender` must be the comment's author, in login and type.
- **Body limit:** the listener reads at most `maxBodySize` bytes and answers `413` without running anything beyond that.

## How is @agboss/github tested?

`@agboss/github` is tested with no network beyond a loopback fake of GitHub (`tests/support/fake-github.ts`), so `npm test` needs no token and no service. The tests include the core's published channel contract and `FakeTransportApp`, the webhook over real HTTP, the poller, the card editor and the GitHub client's rate-limit and ETag paths.

```sh
npm ci
npm run check                 # root, format, suppressions, lint, types, knip, then the tests
MUTATION_SHARD=signature npm run test:mutation   # or: cursor
```

- **`signature` shard:** mutation testing of [`signature.ts`](https://github.com/agbossjs/github/blob/github-v0.1.3/src/signature.ts), `delivery-ledger.ts`, `eligibility.ts` and `answer.ts`.
- **`cursor` shard:** `poll-candidates.ts`, `github-poll.ts`, `external-ref.ts`, `pause-lookup.ts` and `marker.ts`.
- **Gate:** each shard is listed in [`scripts/mutation-shards.mjs`](https://github.com/agbossjs/github/blob/github-v0.1.3/scripts/mutation-shards.mjs); CI runs them incrementally on every pull request and the nightly workflow runs them cold.

## Which licence covers @agboss/github?

`@agboss/github` 0.1.3 is licensed under Apache-2.0, a permissive open-source licence that allows commercial use, as its [`LICENSE`](https://github.com/agbossjs/github/blob/github-v0.1.3/LICENSE) and `package.json` state, with a [`NOTICE`](https://github.com/agbossjs/github/blob/github-v0.1.3/NOTICE) file shipped in the package.
