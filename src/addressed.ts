import { CARD_TITLE } from "./card.js";
import { ANSWER_BELOW } from "./missing-input.js";

/** Pause ids as the core makes them (32 lowercase hex characters), each a word of its own. */
const PAUSE_IDS = /\b[0-9a-f]{32}\b/gu;
/** A line GitHub shows as a quote, which is what its "Quote reply" writes. */
const QUOTED_LINE = /^ {0,3}>.*$/gmu;
/** `@login`, not part of an address (`ops@login`), of a team (`@login/ops`) or of a longer login. */
const MENTION = /(?<![\w@./-])@([a-z0-9][a-z0-9-]*)(?![\w/-])/giu;

/**
 * Whether a free-text comment is clearly meant for the bot that asked `pauseId`: it names the ask's id, quotes its card,
 * or mentions the bot (`botLogin`, when known). A thread is people's own, so only such a comment is answered in public
 * when it is not taken. A quote of another ask's card, which shows that ask's id, is not meant for this one.
 */
export function isAddressed(body: string, pauseId: string, botLogin: string | undefined): boolean {
  const named: readonly string[] = body.match(PAUSE_IDS) ?? [];
  if (named.includes(pauseId) || isMentioned(body, botLogin)) return true;
  return named.length === 0 && quotesCard(body);
}

const quotesCard = (body: string): boolean =>
  (body.match(QUOTED_LINE) ?? []).some(
    (line) => line.includes(CARD_TITLE) || line.includes(ANSWER_BELOW),
  );

/** Whether the person's own words mention the bot; a mention they quote is somebody else's. */
function isMentioned(body: string, botLogin: string | undefined): boolean {
  // an App writes as `name[bot]` and is mentioned as `@name`
  const login = botLogin?.replace(/\[bot\]$/u, "").toLowerCase();
  const own = body.replace(QUOTED_LINE, "");
  return [...own.matchAll(MENTION)].some((found) => String(found[1]).toLowerCase() === login);
}
