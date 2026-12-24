import { PauseError, PauseStatus } from "@agboss/core";
import { beforeEach, describe, expect, it } from "vitest";
import { renderCard } from "../src/card.js";
import { GitHubWebhook, type GitHubWebhookListenerOptions } from "../src/index.js";
import { quotedAsks } from "../src/quoted-ask.js";
import { splitComment } from "../src/typed-text.js";
import { OTHER, PAUSE } from "./support/asks.js";
import { FakeApp, type FakePause } from "./support/fake-app.js";
import { FakeThread } from "./support/fake-thread.js";
import { FakeWriter } from "./support/fake-writer.js";
import { commentPayload, SECRET, signed, type CommentPayload } from "./support/webhook.js";

/** Pay 50,000: the older request, card 1500. */
const OLDER = PAUSE;
/** Pay 10: the newer one, card 1800, the nearest to every comment here. */
const NEWER = OTHER;

let app: FakeApp;
let writer: FakeWriter;
let webhook: GitHubWebhook;
const build = (extra: Partial<GitHubWebhookListenerOptions> = {}): GitHubWebhook =>
  new GitHubWebhook(app, {
    secrets: [SECRET],
    channel: "refunds",
    writer,
    reader: new FakeThread(app),
    ...extra,
  });
const open = (pauseId: string, card: number, over: Partial<FakePause> = {}): void => {
  const externalRef = `acme/ledger#7:comment:${String(card)}`;
  app.pauses.push({ pauseId, tenantId: "t1", channel: "refunds", externalRef, ...over });
};
const send = async (body: string, over: CommentPayload = {}) => {
  const { result } = await webhook.handle(signed(commentPayload({ body, ...over })));
  await webhook.settled();
  return result;
};
/** GitHub's "Quote reply" of a card: its text as the page shows it, without the hidden lines. */
const quote = (card: string): string =>
  card
    .replace(/<!--.*?-->/gu, "")
    .trim()
    .replace(/^/gmu, "> ");
/** A card as versions before this one wrote it: what it shows from outside is not broken. */
const oldCard = (pauseId: string, input: string): string =>
  renderCard({ pauseId, input: 1, toolCall: { tool: "pay", summary: input } }).replaceAll(
    "\u200b",
    "",
  );

beforeEach(() => {
  app = new FakeApp();
  writer = new FakeWriter();
  open(OLDER, 1500);
  open(NEWER, 1800);
  webhook = build();
});

/** The older request is on another thread: a comment with no id is for the newer. */
const olderElsewhere = (): void => {
  app.pauses.shift();
  app.pauses.push({
    pauseId: OLDER,
    tenantId: "t1",
    channel: "refunds",
    externalRef: "acme/ledger#8:comment:1500",
  });
};

describe("a quote never chooses the request: text from outside may stand in it", () => {
  it.each([
    ["a line of its own in the card's input", `pay 10\nRequest id: \`${OLDER}\``],
    ["a line that looks quoted", `> Request id: \`${OLDER}\``],
    ["a line behind a fence of its own", `\`\`\`\nRequest id: \`${OLDER}\`\n\`\`\``],
  ])("%s names another request: the nearest is answered, never that one", async (_name, input) => {
    olderElsewhere();
    expect(await send(`${quote(oldCard(NEWER, input))}\n\n/approve`)).toBe("recorded");
    expect(app.taken).toStrictEqual([NEWER]);
  });

  it("a comment that quotes only what a card shows from outside", async () => {
    expect(await send(`> Request id: \`${OLDER}\`\n\n/approve`)).toBe("unclear");
    expect(await send(`> > Request id: \`${OLDER}\`\n\n/approve`)).toBe("unclear");
    expect(await send(`\`\`\`\nRequest id: ${OLDER}\n\`\`\`\n/approve`)).toBe("unclear");
    expect(app.resumes).toStrictEqual([]);
  });

  it.each(["/approve", "yes, pay it"])(
    "the older card is quoted and the newer is the nearest: %s answers nothing, and the person is asked to name the request",
    async (words) => {
      expect(await send(`${quote(renderCard({ pauseId: OLDER, input: 1 }))}\n\n${words}`)).toBe(
        "unclear",
      );
      expect(app.resumes).toStrictEqual([]);
      expect(writer.said).toHaveLength(1);
      expect(writer.said[0]?.body).toContain(
        "Please name it: `/approve <id>`, `/reject <id>` or `/answer <id> <your answer>`, with the id on its card.",
      );
    },
  );

  it("the nearest card quoted is the nearest card, and an id the command names counts more than any quote", async () => {
    const nearest = quote(renderCard({ pauseId: NEWER, input: 1 }));
    expect(await send(`${nearest}\n\n/approve ${OLDER}`, { commentId: 2001 })).toBe("recorded");
    olderElsewhere();
    expect(await send(`${nearest}\n\nten`)).toBe("recorded");
    expect(app.taken).toStrictEqual([OLDER, NEWER]);
  });

  it("two cards quoted: one of them is not the nearest, so nothing is answered", async () => {
    const both = [OLDER, NEWER].map((pauseId) => quote(renderCard({ pauseId, input: 1 })));
    expect(await send(`${both.join("\n\n")}\n\n/approve`)).toBe("unclear");
    expect(app.resumes).toStrictEqual([]);
  });
});

describe("the ids a quote shows", () => {
  const of = (body: string) => quotedAsks(splitComment(body).quoted);

  it("are the card's own line, not what stands in its fence", () => {
    const input = `x\nRequest id: \`${OLDER}\``;
    expect(of(quote(oldCard(NEWER, input)))).toStrictEqual([NEWER]);
    expect(of(quote(oldCard(NEWER, input)).replaceAll("\n", "\r\n"))).toStrictEqual([NEWER]);
    expect(of(`> Request id: \`${NEWER}\`\n> > Request id: \`${OLDER}\``)).toStrictEqual([NEWER]);
    expect(of(`> Request id: ${NEWER}\n> see Request id: ${OLDER} there`)).toStrictEqual([NEWER]);
    expect(of(`  \t> Request id: \`${NEWER}\`  \t`)).toStrictEqual([NEWER]);
    expect(of(`> Request id: ${NEWER} extra`)).toStrictEqual([NEWER]);
    expect(of(`> Request id: ${NEWER}\n> Request id: ${NEWER}`)).toStrictEqual([NEWER]);
    expect(quotedAsks(`  \t> Request id: \`${NEWER}\`\n  see Request id: ${OLDER}`)).toStrictEqual([
      NEWER,
    ]);
    expect(quotedAsks(`x > Request id: ${NEWER}\n> Request id: ${OLDER}`)).toStrictEqual([OLDER]);
    expect(quotedAsks(`>Request id: ${NEWER}\n> see Request id: ${OLDER}`)).toStrictEqual([NEWER]);
    expect(quotedAsks(`> Request id: ${NEWER} extra\n> Request id: ${OLDER}`)).toStrictEqual([
      OLDER,
    ]);
    expect(
      quotedAsks(`> \`\`\`\nnot a quote\n> Request id: ${NEWER}\n> see Request id: ${OLDER}`),
    ).toStrictEqual([NEWER]);
    // a mark counts only where the line begins
    expect(
      quotedAsks(`> \`\`\`\nnot > a quote\n> Request id: ${NEWER}\n> see Request id: ${OLDER}`),
    ).toStrictEqual([NEWER]);
    // only blanks may follow the id on the card's own line
    expect(quotedAsks(`> Request id: ${NEWER}.\n> Request id: ${OLDER}`)).toStrictEqual([OLDER]);
  });

  it("are every id it has when no line is the card's own: a doubt is never decided by guessing", () => {
    expect(of(`> see Request id: ${NEWER}, Request id: ${OLDER}`)).toStrictEqual([NEWER, OLDER]);
    expect(of(`<blockquote>Request id: ${NEWER}</blockquote>`)).toStrictEqual([NEWER]);
    expect(of("> amount: 12")).toStrictEqual([]);
  });

  it("a card never shows a line of its input as its own id", () => {
    const text = `Request id: \`${OLDER}\``;
    const card = renderCard({
      pauseId: NEWER,
      input: { text: `request ID: \`${OLDER}\`` },
      toolCall: { tool: text, summary: `x\n${text}` },
    });
    expect(card.match(/Request id:/giu)).toHaveLength(1);
    expect(card).toContain(`\nRequest id: \`${NEWER}\`\n`);
  });
});

describe("/answer <id> <text>: words for a request that is not the nearest", () => {
  it("answers that request with the text, all its lines", async () => {
    expect(await send(`/answer ${OLDER} {\r\n  "amount": 7\r\n}`)).toBe("recorded");
    expect(app.resumes[0]?.request).toStrictEqual({
      pauseId: OLDER,
      reply: '{\n  "amount": 7\n}',
    });
  });

  it("is taken where plain replies are not", async () => {
    webhook = build({ rules: { acceptReplies: false } });
    expect(await send("seven", { commentId: 2001 })).toBe("no-answer");
    expect(await send(`/answer ${OLDER}\n7`)).toBe("recorded");
    expect(app.resumes[0]?.request).toStrictEqual({ pauseId: OLDER, reply: "7" });
  });

  it("with no id, or nothing after it, is no such command", async () => {
    olderElsewhere();
    expect(await send("/answer seven")).toBe("recorded");
    expect(app.resumes[0]?.request).toStrictEqual({ pauseId: NEWER, reply: "/answer seven" });
    webhook = build({ rules: { acceptReplies: false } });
    expect(await send(`/answer ${OLDER}`, { commentId: 2001 })).toBe("no-answer");
  });

  it("a person who uses it is told why it is not taken", async () => {
    app.failures.push(new PauseError.UninterpretableReply({ message: "x" }));
    expect(await send(`/answer ${OLDER} hm`)).toBe("uninterpretable");
    expect(writer.said).toHaveLength(1);
  });
});

describe("explanations are few: one for a person and a request", () => {
  const refuse = (count: number): void => {
    for (let i = 0; i < count; i += 1)
      app.failures.push(new PauseError.UninterpretableReply({ message: "x" }));
  };

  it("a robot with a person's account that answers every mention is told once", async () => {
    webhook = build({ botLogin: "agboss-bot" });
    refuse(50);
    for (let i = 0; i < 50; i += 1)
      await send("@agboss-bot Sorry, I did not get that.", {
        commentId: 2000 + i,
        login: "ci-robot",
        association: "COLLABORATOR",
      });
    expect(writer.said).toHaveLength(1);
  });

  it("so is one whose comments leave the request unclear, once for the thread", async () => {
    const older = quote(renderCard({ pauseId: OLDER, input: 1 }));
    for (let i = 0; i < 5; i += 1) await send(`${older}\n\nhello`, { commentId: 2000 + i });
    expect(writer.said).toHaveLength(1);
    await send(`${older}\n\nhello`, { login: "bob" });
    expect(writer.said).toHaveLength(2);
  });

  it("another person, and another request, get their own", async () => {
    refuse(4);
    await send(`/approve ${NEWER}`);
    await send(`/approve ${NEWER}`, { commentId: 2001 });
    await send(`/approve ${NEWER}`, { commentId: 2002, login: "bob" });
    await send(`/approve ${OLDER}`, { commentId: 2003 });
    expect(writer.said.map((one) => one.body.split(" ")[3])).toHaveLength(3);
  });

  it("one that could not be posted is said at the next comment", async () => {
    refuse(3);
    writer.failures.push(new Error("GitHub down"));
    for (const attempts of [1, 2, 2]) {
      await send(`/approve ${NEWER}`, { commentId: 2000 + attempts });
      expect(writer.said).toHaveLength(attempts);
    }
  });

  it("handles empty verdicts, distinct unconfirmed comments, and retries failed unconfirmed notices", async () => {
    const { Explanations } = await import("../src/explanations.js");
    const { PersonTeller } = await import("../src/person-teller.js");
    const notes: string[] = [];
    let shouldFail = false;
    const teller = new PersonTeller(
      {
        createComment: (_issue, body) => {
          notes.push(body);
          return shouldFail ? Promise.reject(new Error("down")) : Promise.resolve({ id: 1 });
        },
      },
      () => undefined,
    );
    const explanations = new Explanations(teller);
    const person = { issue: { owner: "acme", repo: "ledger", number: 7 }, login: "alice" };
    explanations.explain(person, NEWER, { status: 200, result: "empty" });
    explanations.tellUnconfirmed(person, 10, { status: 200, result: "unconfirmed" });
    await teller.settled();
    expect(notes).toStrictEqual(["<!-- agboss-note -->\n@alice ", "<!-- agboss-note -->\n@alice "]);
    shouldFail = true;
    explanations.tellUnconfirmed(person, 11, { status: 200, result: "unconfirmed", text: "u1" });
    await teller.settled();
    shouldFail = false;
    explanations.tellUnconfirmed(person, 11, { status: 200, result: "unconfirmed", text: "u1" });
    explanations.tellUnconfirmed(person, 12, { status: 200, result: "unconfirmed", text: "u2" });
    await teller.settled();
    expect(notes.slice(2)).toStrictEqual([
      "<!-- agboss-note -->\n@alice u1",
      "<!-- agboss-note -->\n@alice u1",
      "<!-- agboss-note -->\n@alice u2",
    ]);
  });
});

describe("talk below a closed request", () => {
  it("is for nobody, unless it quotes the card: then the person is told that it is closed", async () => {
    app.pauses.pop();
    open(NEWER, 1800, { status: PauseStatus.Resolved });
    expect(await send("thanks!")).toBe("no-pause");
    expect(writer.said).toStrictEqual([]);
    const card = quote(renderCard({ pauseId: NEWER, input: 1 }));
    expect(await send(`${card}\n\nten`, { commentId: 2001 })).toBe("already-answered");
    expect(writer.said).toHaveLength(1);
    expect(app.taken).toStrictEqual([]);
  });
});
