/** A comment in two: what the person typed, and what they cite. */
export interface SplitComment {
  readonly typed: string;
  readonly quoted: string;
}

/** A quoted line, however deep, also as an item of a list. */
const QUOTED_LINE = /^[ \t]*(?:(?:[-*+]|\d{1,9}[.)])[ \t]+)*>/u;
/** What opens a code block; one of backticks has none after it on its line (that is inline code). */
const FENCE = /^[ \t]*(?:(`{3,})[^`]*|(~{3,}).*)$/u;
/** The tags of the same two in HTML. */
const TAG = /<(\/?)(?:blockquote|pre)\b[^<>]*>/giu;

/**
 * Splits a comment. A card shows a line that would answer it, so a person who quotes it and asks "why so much?" must not
 * be read as having answered with the quoted line: a quote, nested or not, and a code block, which is how the card
 * itself shows that line, are not what the person typed.
 */
export function splitComment(body: string): SplitComment {
  const html = splitHtml(body);
  const typed: string[] = [];
  const quoted: string[] = [html.quoted];
  let fence: string | undefined;
  for (const line of html.typed.split(/\r?\n/u)) {
    const opened = fence === undefined ? fenceOf(line) : undefined;
    const isTyped = fence === undefined && opened === undefined && !QUOTED_LINE.test(line);
    (isTyped ? typed : quoted).push(line);
    if (fence !== undefined && closes(line, fence)) fence = undefined;
    else fence ??= opened;
  }
  return { typed: typed.join("\n"), quoted: quoted.join("\n") };
}

/** The run that opens a code block on this line. */
export function fenceOf(line: string): string | undefined {
  const [, backticks, tildes] = FENCE.exec(line) ?? [];
  return backticks ?? tildes;
}

/** A block ends with a run of its own mark, as long as the one that opened it or longer, alone on its line. */
export function closes(line: string, fence: string): boolean {
  const run = line.trim();
  return run.length >= fence.length && run === fence.charAt(0).repeat(run.length);
}

/** Takes the HTML quotes and code blocks out, nested ones with the outer; one that is never closed runs to the end. */
function splitHtml(body: string): SplitComment {
  const typed: string[] = [];
  const quoted: string[] = [];
  let depth = 0;
  let from = 0;
  const take = (to: number): void => {
    (depth === 0 ? typed : quoted).push(body.slice(from, to));
    from = to;
  };
  for (const tag of body.matchAll(TAG)) {
    const isClosing = tag[1] === "/";
    if (isClosing && depth === 0) continue;
    const end = tag.index + tag[0].length;
    // the tags belong to what they enclose
    take(isClosing ? end : tag.index);
    depth += isClosing ? -1 : 1;
  }
  take(body.length);
  // a line of its own each: what is left out never makes one value of the text on both sides
  return { typed: typed.join("\n"), quoted: quoted.join("") };
}

/** A login as a mention spells it: an App writes as `name[bot]` and is mentioned as `@name`. */
export const mentionedAs = (login: string | undefined): string | undefined =>
  login?.replace(/\[bot\]$/u, "").toLowerCase();

const LEADING_MENTION = /^\s*@([a-z0-9][a-z0-9-]*)(?:\[bot\])?(?![\w/-])[,:]?\s*/iu;

/** `text` without the mention of the bot it opens with. */
export function withoutMention(text: string, botLogin: string | undefined): string {
  const [mention, login] = LEADING_MENTION.exec(text) ?? [];
  if (mention === undefined || login?.toLowerCase() !== mentionedAs(botLogin)) return text;
  return text.slice(mention.length);
}
