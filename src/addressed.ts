import { CARD_TITLE } from "./card.js";
import { ANSWER_BELOW } from "./missing-input.js";
import { mentionedAs, splitComment } from "./typed-text.js";

/** Pause ids as the core makes them (32 lowercase hex characters), each a word of its own. */
const PAUSE_IDS = /\b[0-9a-f]{32}\b/gu;
/** `@login`, not part of an address (`ops@login`), of a team (`@login/ops`) or of a longer login. */
const MENTION = /(?<![\w@./-])@([a-z0-9][a-z0-9-]*)(?![\w/-])/giu;

/**
 * Whether a free-text comment is clearly meant for the bot that asked `pauseId`: it names the ask's id, quotes its card,
 * or mentions the bot (`botLogin`, when known). A thread is people's own, so only such a comment is answered in public
 * when it is not taken. A quote of another ask's card, which shows that ask's id, is not meant for this one.
 */
export function isAddressed(body: string, pauseId: string, botLogin: string | undefined): boolean {
  const named: readonly string[] = body.match(PAUSE_IDS) ?? [];
  if (named.includes(pauseId)) return true;
  const { typed, quoted } = splitComment(body);
  // a mention inside a quote is somebody else's
  if (isMentioned(typed, botLogin)) return true;
  return named.length === 0 && (quoted.includes(CARD_TITLE) || quoted.includes(ANSWER_BELOW));
}

function isMentioned(text: string, botLogin: string | undefined): boolean {
  const login = mentionedAs(botLogin);
  return [...text.matchAll(MENTION)].some((found) => String(found[1]).toLowerCase() === login);
}
