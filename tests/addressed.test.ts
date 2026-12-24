import { describe, expect, it } from "vitest";
import { isAddressed } from "../src/addressed.js";
import { renderCard } from "../src/card.js";
import { OTHER, PAUSE } from "./support/asks.js";

const BOT = "agboss-bot[bot]";
const quoted = (text: string) => text.replace(/^/gmu, "> ");
const cardOf = (pauseId: string, input: unknown = { amount: 1 }) => renderCard({ pauseId, input });

describe("a comment is meant for the bot", () => {
  it.each([
    ["names the ask's id", `for ${PAUSE}: twelve`],
    ["quotes the whole card", `${quoted(cardOf(PAUSE))}\n\ntwelve`],
    ["quotes the card's title", "  > ### AGBoss needs an answer\n\ntwelve"],
    ["quotes how to answer a missing input", "> Reply in a comment below with:\n\ntwelve"],
    ["opens with a mention", "@agboss-bot twelve"],
    ["mentions the bot in any case, inside a sentence", "I think, @AGBoss-Bot, twelve"],
    ["ends with a mention", "twelve, @agboss-bot"],
    ["mentions the bot beside another ask's id", `@agboss-bot not ${OTHER}`],
  ])("when it %s", (_name, body) => {
    expect(isAddressed(body, PAUSE, BOT)).toBe(true);
  });

  it("by a mention of a user the token belongs to, too", () => {
    expect(isAddressed("@release-robot twelve", PAUSE, "release-robot")).toBe(true);
  });
});

describe("a comment is not meant for the bot", () => {
  it.each([
    ["is plain talk", "nice weather"],
    ["quotes a person", "> what a nice weather\n\nyes"],
    ["speaks of the title without quoting it", "why does it say AGBoss needs an answer?"],
    ["quotes another ask's card", `${quoted(cardOf(OTHER))}\n\ntwelve`],
    ["names another ask's id", `for ${OTHER}: twelve`],
    ["has the id inside a longer one", `a${PAUSE}`],
    ["mentions a longer login", "@agboss-bots twelve"],
    ["mentions a team of that name", "@agboss-bot/ops twelve"],
    ["has it in an address", "write to ops@agboss-bot please"],
    ["quotes somebody's mention", "> @agboss-bot twelve\n\nno, thirteen"],
  ])("when it %s", (_name, body) => {
    expect(isAddressed(body, PAUSE, BOT)).toBe(false);
  });

  it("by a mention, when the bot's login is not known", () => {
    expect(isAddressed("@agboss-bot twelve", PAUSE, undefined)).toBe(false);
  });
});
