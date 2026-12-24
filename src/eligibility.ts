import type { GitHubAnswerRules } from "./answer-rules.js";
import type { GitHubComment } from "./github-comment.js";
import { isOwnComment } from "./marker.js";

/**
 * Whether a comment is by somebody who may be heard: a person (not a bot, not an organisation and not a program that acts
 * with a person's token) whom the rules let answer.
 */
export const isByAnswerer = (comment: GitHubComment, rules: GitHubAnswerRules): boolean =>
  comment.authorType === "User" &&
  !comment.isViaApp &&
  rules.answerers.includes(comment.association);

/** Whether a comment was changed after it was written. */
export const isEdited = ({ createdAt, updatedAt }: GitHubComment): boolean =>
  createdAt !== updatedAt;

/**
 * Whether a comment may be heard at all, before its text is read: by somebody who may be, and never edited since it was
 * written. An edited comment is ignored in both modes: a command that was changed after it was seen is not the command
 * that was written.
 */
export const isHeard = (comment: GitHubComment, rules: GitHubAnswerRules): boolean =>
  isByAnswerer(comment, rules) && !isEdited(comment);

/** Whether a comment of the channel's own account may have been a card that somebody edited: it says nothing of a pause any more. */
export const isLostCard = (comment: GitHubComment): boolean =>
  isEdited(comment) && !isOwnComment(comment.body);
