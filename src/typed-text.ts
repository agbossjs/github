/** A comment in two: what the person typed, and what they cite. */
export interface SplitComment {
  readonly typed: string;
  readonly quoted: string;
  /** What was typed before the last thing cited: an answer with something cited below it is more than the answer. */
  readonly above: string;
  /** Something stands in a code block of the person's own. */
  readonly hasCode: boolean;
}

/** A quoted line, however deep, also as an item of a list. */
const QUOTED_LINE = /^[ \t]*(?:(?:[-*+]|\d{1,9}[.)])[ \t]+)*>/u;
/** What opens a code block; one of backticks has none after it on its line (that is inline code). */
const FENCE = /^[ \t]*(?:(`{3,})[^`]*|(~{3,}).*)$/u;
/** Inline code, which is passed over, or a tag of the same two in HTML. */
const TAG = /(?<!`)(`+)(?!`)[^\n]*?(?<!`)\1(?!`)|<(\/?)(blockquote|pre)\b[^<>]*>/giu;

/**
 * Splits a comment. A card shows a line that would answer it, so a person who quotes it and asks "why so much?" must not
 * be read as having answered with the quoted line: a quote, nested or not, and a code block, which is how the card
 * itself shows that line, are not what the person typed.
 */
export function splitComment(body: string): SplitComment {
  const splitter = new Splitter();
  for (const { text, isCode } of htmlParts(body)) {
    if (isCode !== undefined) splitter.cite(text, isCode);
    // a line of its own each: what is cited never makes one value of the text on both sides
    else for (const line of text.split(/\r?\n/u)) splitter.line(line);
  }
  return splitter.result();
}

class Splitter {
  readonly #typed: string[] = [];
  readonly #quoted: string[] = [];
  /** How many typed lines stand before the last thing cited. */
  #above = 0;
  #hasCode = false;
  #fence: string | undefined;

  cite(text: string, isCode: boolean): void {
    this.#quoted.push(text);
    this.#above = this.#typed.length;
    this.#hasCode ||= isCode;
  }

  line(line: string): void {
    if (this.#fence !== undefined) {
      const isEnd = closes(line, this.#fence);
      this.cite(line, !isEnd && line.trim() !== "");
      if (isEnd) this.#fence = undefined;
      return;
    }
    this.#fence = fenceOf(line);
    if (this.#fence !== undefined || QUOTED_LINE.test(line)) this.cite(line, false);
    else this.#typed.push(line);
  }

  result(): SplitComment {
    return {
      typed: this.#typed.join("\n"),
      quoted: this.#quoted.join("\n"),
      above: this.#typed.slice(0, this.#above).join("\n"),
      hasCode: this.#hasCode,
    };
  }
}

/** The run that opens a code block on this line. */
export function fenceOf(line: string): string | undefined {
  const match = FENCE.exec(line);
  return match === null ? undefined : (match[1] ?? match[2]);
}

/** A block ends with a run of its own mark, as long as the one that opened it or longer, alone on its line. */
export function closes(line: string, fence: string): boolean {
  const run = line.trim();
  return run.length >= fence.length && run === fence.charAt(0).repeat(run.length);
}

/** A piece of a comment; `isCode`: an HTML code block (true) or quote (false), with its tags. */
interface HtmlPart {
  readonly text: string;
  readonly isCode?: boolean;
}

/** Cuts the HTML quotes and code blocks out, nested ones with the outer; one that is never closed runs to the end. */
function htmlParts(body: string): readonly HtmlPart[] {
  const parts: HtmlPart[] = [];
  let depth = 0;
  let from = 0;
  // Stryker disable next-line BooleanLiteral: overwritten whenever depth rises above 0
  let isCode = false;
  const tags = [...body.matchAll(TAG)].filter(([, inlineCode]) => inlineCode === undefined);
  for (const tag of tags) {
    const isClosing = tag[2] === "/";
    if (isClosing && depth === 0) continue;
    if (depth === 0) {
      parts.push({ text: body.slice(from, tag.index) });
      from = tag.index;
      // Stryker disable next-line OptionalChaining: TAG always captures group 3 when inlineCode is undefined
      const tagName = tag[3]?.toLowerCase();
      isCode = tagName === "pre";
    }
    depth += isClosing ? -1 : 1;
    if (depth > 0) continue;
    const end = tag.index + tag[0].length;
    parts.push({ text: body.slice(from, end), isCode });
    from = end;
  }
  return [...parts, { text: body.slice(from), ...(depth === 0 ? {} : { isCode }) }];
}

/** A login as a mention spells it: an App writes as `name[bot]` and is mentioned as `@name`. */
export const mentionedAs = (login: string | undefined): string | undefined =>
  login?.replace(/\[bot\]$/u, "").toLowerCase();

const LEADING_MENTION = /^\s*@([a-z0-9][a-z0-9-]*)(?:\[bot\])?(?![\w/-])[,:]?\s*/iu;

/** `text` without the mention of the bot it opens with. */
export function withoutMention(text: string, botLogin: string | undefined): string {
  const [mention, login] = LEADING_MENTION.exec(text) ?? [];
  if (mention === undefined) return text;
  // Stryker disable next-line OptionalChaining: LEADING_MENTION always captures login when mention is defined
  const given = login?.toLowerCase();
  return given === mentionedAs(botLogin) ? text.slice(mention.length) : text;
}
