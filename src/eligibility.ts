import type { GitHubAnswerRules } from "./answer-rules.js";
import type { GitHubComment } from "./github-comment.js";

/**
 * Whether a comment may be heard at all, before its text is read: written by a person (not a bot, not an
 * organisation and not by a program that acts with a person's token), by someone the rules let answer, and never edited since it was written. An edited comment is
 * ignored in both modes: a command that was changed after it was seen is not the command that was written.
 */
export const isHeard = (comment: GitHubComment, rules: GitHubAnswerRules): boolean =>
  comment.authorType === "User" &&
  !comment.isViaApp &&
  rules.answerers.includes(comment.association) &&
  comment.createdAt === comment.updatedAt;
