# github

GitHub channel and listener for AGBoss HarnessDSL: Issue &amp; PR approvals, external tasks, signed webhooks and NAT-free polling. npm: @agboss/github.

A pause (`@ToolApproval`, `@ExternalTask`) is asked on an Issue or Pull Request as a Markdown card and answered by a
comment: `/approve [reason]`, `/reject [reason]`, or free text read by the pause's `@ChannelInterpreter`. No SDK:
the REST client is `fetch`, the App's JWT is `node:crypto`. `@agboss/core` `0.1.3` is a peer dependency, pinned exactly.

## Declare the channel

```ts
@Channel({
  name: "refund-github-channel",
  description: "Asks on the refund's GitHub issue",
  target: RefundTask,
  ttl: days(1),
  pollInterval: seconds(30), // NAT-free mode; at least seconds(5)
  deps: [GitHubWritePort, GitHubReadPort, Logger, Clock], // both optional: a notice with no card says so there
})
export class RefundChannel extends GitHubChannel<RefundTask> {
  protected override issueOf(ask: GitHubAsk<RefundTask>): GitHubIssueRef {
    return { owner: ask.input.owner, repo: ask.input.repo, number: ask.input.issue };
  }
}
```

List `GitHubClient` in the application's `services` and bind its settings, pure data read from `defineEnv`:

```ts
@Injectable({ deps: [appEnv] })
class Settings implements GitHubSettings {
  readonly auth = { kind: "token", token: this.env.githubToken } as const; // secret("GITHUB_TOKEN")
  constructor(private readonly env: typeof appEnv) {}
}
// provide(GITHUB_SETTINGS, Settings)
// App instead of a token: { kind: "app", appId, installationId, privateKey: secret("GITHUB_APP_KEY") }
```

`GitHubClient` implements both ports: `GitHubReadPort` (`effect: "reads"`, what `poll` may call) and `GitHubWritePort`
(`effect: "writes-external"`, what `send` and the notices call).

## Two ways back

- **Signed webhook.** `http.createServer(githubWebhookListener(app, { secret }).handler)`; add an `issue_comment`
  webhook (content type JSON) with the same secret. `X-Hub-Signature-256` is verified over the raw bytes in constant time
  and fails closed; a repeated `X-GitHub-Delivery` is refused (409); nothing of an unsigned request is read.
- **NAT-free.** `poll` reads the thread (`since` the pause was asked, conditional with `ETag`: an unchanged thread is a
  `304` and costs no rate-limit point) and offers the comment that answers the pause, with its author as the verified actor.
  The pause's `externalRef` (`owner/repo#issue:comment:id`) is the cursor: any instance, after any restart, reads the same
  thread and offers the same comment; the core's claim lets one poller in, and the pause is answered once.

Either way the channel only says who the person is (`{ id: login }`, from the payload's `sender`): whether they may answer
is the target's `permitAnswer`. A command also needs a commenter the rules hear (`author_association` OWNER, MEMBER or
COLLABORATOR by default; never a bot, never an edited comment).

## Keeping the card true

`issueOf` says where `send` posts the card. Every later notice (closed, timeout changed, expiring, reassigned, answer not
taken, join failed) edits the card by the pause's `externalRef` alone (`owner/repo#issue:comment:id`, the notice's
`event.externalRef`), so any instance does it and a restart loses nothing. The comment must open with the pause's own
marker, or nothing is written. A pause with no `externalRef` has no card: its notice does nothing (and says so to the
`Logger` (with a `Clock`), when given). A notice is applied once per `deliveryId`.

## Which pause a comment answers

The newest card above it on the thread, or the pause a command names: `/approve <id> reason` (the id is on the card). The
webhook answers a pause by its recorded `externalRef` only: the card must be on that thread and above the comment.

## Limits

One thread's listing reads up to 1000 comments (more fails closed). Delivery ids are remembered in memory per instance;
across instances the core's one-answer-per-pause rule is the guard. Pull request review events are not read.

## Security

Secrets, signatures and payload bodies are never logged, never in an error, never in an answer. The token is sent only
over `https` (plain `http` to a loopback host, for tests), and redirects are not followed.
