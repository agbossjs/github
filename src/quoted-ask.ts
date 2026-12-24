import { closes, fenceOf } from "./typed-text.js";

/** One level of a quote's mark. */
const QUOTE_MARK = /^[ \t]*> ?/u;
/** The line of a card that says which ask it is, whole. */
const OWN_LINE = /^Request id: `?([0-9a-f]{32})`?[ \t]*$/u;
/** Any text that reads like it. */
const ANY_ID = /Request id: `?([0-9a-f]{32})\b/giu;

/**
 * The asks whose cards a comment quotes, each once. A card also shows text from outside (a tool's arguments, a summary), in
 * a code block, and that text may read like the line with the card's id. So the card's own line counts: a whole line of
 * the quote, outside its code blocks and the quotes inside it. When the quote has no such line, every id it has does. The ids only
 * ever say that a comment is not for the nearest card: they never choose a request.
 */
export function quotedAsks(quoted: string): readonly string[] {
  const own = ownIds(quoted);
  const ids = own.length > 0 ? own : [...quoted.matchAll(ANY_ID)].map((found) => String(found[1]));
  return [...new Set(ids)];
}

function ownIds(quoted: string): readonly string[] {
  const ids: string[] = [];
  let fence: string | undefined;
  for (const line of quoted.split("\n")) {
    const mark = QUOTE_MARK.exec(line)?.[0];
    // a code block of a quote ends with the quote
    if (mark === undefined) fence = undefined;
    if (mark === undefined) continue;
    const text = line.slice(mark.length);
    const id = OWN_LINE.exec(text)?.[1];
    if (fence !== undefined) fence = closes(text, fence) ? undefined : fence;
    else if (id === undefined) fence = fenceOf(text);
    else ids.push(id);
  }
  return ids;
}
