import type { Verdict } from "./answer-refusal.js";
import type { UnusableAnswer } from "./answer.js";
import { UNCLEAR } from "./card-thread.js";

/** The words are for a request, and nobody can say which: never guessed. The channel is named: another one of the thread may have taken them. */
export const notClear = (channel: string): Verdict => ({
  status: 202,
  result: UNCLEAR,
  text: `Nothing was recorded for the channel "${channel}": I cannot tell which of its requests you mean. Please name it: \`/approve <id>\`, \`/reject <id>\` or \`/answer <id> <your answer>\`, with the id on its card.`,
});

/** What became of an answer that cannot be taken as it is written, and how to write it. */
export const NOT_USABLE: Readonly<Record<UnusableAnswer["kind"], Verdict>> = {
  "more-below": {
    status: 202,
    result: "more-below",
    text: "Nothing was recorded, because your comment has more than the answer. Please comment again with the answer alone: a command on one line (`/approve <your reason>` or `/reject <your reason>`), or your answer in words, with no quote and no code block below it. If you answer by e-mail, delete the old message below your answer.",
  },
  "only-code": {
    status: 202,
    result: "only-code",
    text: "Nothing was recorded, because I do not read code blocks. Please comment again with your answer as plain text, in the form the request shows, for example:\n\namount: 12",
  },
};

/** The comment was deleted or edited after it was delivered: its writer took it back, and need not be told. */
export const WITHDRAWN: Verdict = { status: 202, result: "withdrawn" };
