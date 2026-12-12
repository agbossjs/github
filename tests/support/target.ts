import { Channel, ExternalTask, PauseRespondent } from "@agboss/core";
import { Bool, Integer, Text } from "@agboss/core/dto";
import { days, seconds } from "@agboss/core/units";
import {
  GitHubChannel,
  GitHubReadPort,
  GitHubWritePort,
  type GitHubAsk,
  type GitHubIssueRef,
} from "../../src/index.js";

export class RefundAskDto {
  @Text({ prompt: "the repository's owner" })
  owner!: string;

  @Text({ prompt: "the repository" })
  repo!: string;

  @Integer({ prompt: "the issue or pull request" })
  issue!: number;

  @Integer({ prompt: "the amount" })
  amount!: number;
}

export class RefundDecisionDto {
  @Bool({ prompt: "whether the refund may be paid" })
  approved!: boolean;

  @Text({ prompt: "why", optional: true })
  reason?: string;
}

/** Only these GitHub logins may answer. */
export const ALLOWED = new Set(["alice", "bob"]);

@ExternalTask({
  name: "refund-external-task",
  description: "A refund a person must approve",
  input: RefundAskDto,
  output: RefundDecisionDto,
  respondent: PauseRespondent.Delegate,
  timeout: days(1),
})
export class RefundTask {
  permitAnswer(ctx: { readonly actor?: { readonly id: string } }): boolean {
    return ctx.actor !== undefined && ALLOWED.has(ctx.actor.id);
  }
}

@Channel({
  name: "refund-github-channel",
  description: "Asks on the refund's GitHub issue",
  target: RefundTask,
  ttl: days(1),
  pollInterval: seconds(30),
  deps: [GitHubWritePort, GitHubReadPort],
})
export class RefundChannel extends GitHubChannel<RefundTask> {
  protected override issueOf(ask: GitHubAsk<RefundTask>): GitHubIssueRef {
    // without the project's generated flow types the input is opaque: read it as the DTO the workflow sent
    const input: unknown = ask.input;
    const { owner, repo, issue } = input as RefundAskDto;
    return { owner, repo, number: issue };
  }
}

export const INPUT = { owner: "acme", repo: "ledger", issue: 7, amount: 10 } as const;
export const THREAD = { owner: "acme", repo: "ledger", number: 7 } as const;
