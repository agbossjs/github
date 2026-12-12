/**
 * What a comment must be, and say, to answer a pause: the one rule set the webhook and the poller share, so the
 * two modes can never disagree about the same comment.
 */

/** What `/approve` and `/reject` mean for the pause's target. */
export interface GitHubCommand {
  readonly verb: "approve" | "reject";
  /** What followed the verb on its line: a reason, a note; absent when nothing did. */
  readonly note?: string;
}

export interface GitHubAnswerRules {
  /**
   * The decision a slash command gives, in the target's output DTO. The default fits a `@ToolApproval`:
   * `{ approved, reason? }`. An `@ExternalTask` with another output maps the command to its own.
   */
  readonly decide: (command: GitHubCommand) => unknown;
  /**
   * Who may be heard at all, by `author_association`: a comment of anyone else is ignored before it costs a poll or a
   * resume. A first filter only: whether the person may answer this pause stays the target's `permitAnswer`.
   */
  readonly answerers: readonly string[];
  /** Whether a comment that is no command is offered as a free-text reply to the pause's `@ChannelInterpreter`. */
  readonly acceptReplies: boolean;
}

export const DEFAULT_ANSWERERS: readonly string[] = ["OWNER", "MEMBER", "COLLABORATOR"];

export const DEFAULT_ANSWER_RULES: GitHubAnswerRules = {
  decide: (command) => ({
    approved: command.verb === "approve",
    ...(command.note === undefined ? {} : { reason: command.note }),
  }),
  answerers: DEFAULT_ANSWERERS,
  acceptReplies: true,
};

/** The rules with the caller's overrides over the defaults. */
export const answerRulesOf = (
  given: Partial<GitHubAnswerRules> | undefined,
): GitHubAnswerRules => ({
  ...DEFAULT_ANSWER_RULES,
  ...given,
});
