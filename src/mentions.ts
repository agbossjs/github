import type { PauseAssignment } from "@agboss/core";
import { regionIn } from "./marker.js";
import { teamOf } from "./team.js";

const MAX_MENTIONS = 50;
const LOGIN = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})(?:\[bot\])?$/u;
const MENTION = /@(\S+)/gu;

/** The region of a card that says whom the pause is for. */
export const PEOPLE = "assignees";

/** The mentions the card notifies, teams first: only well-formed team and login names, never a text taken as it came. */
export function mentionsOf(assignment: PauseAssignment): string {
  // Stryker disable next-line ArrayDeclaration: "Stryker was here" fails LOGIN regex
  const assignees = assignment.assignees ?? [];
  // Stryker disable next-line ArrayDeclaration: "Stryker was here" fails teamOf
  const assigneeGroups = assignment.assigneeGroups ?? [];
  const valid = [
    ...assigneeGroups.filter((one) => teamOf(one) !== undefined),
    ...assignees.filter((one) => LOGIN.test(one)),
  ];
  if (valid.length === 0) return "";
  const left = valid.length - MAX_MENTIONS;
  const more = left > 0 ? ` and ${String(left)} more` : "";
  const named = valid.slice(0, MAX_MENTIONS).map((one) => `@${one}`);
  return `\n\ncc ${named.join(" ")}${more}`;
}

/**
 * The teams a card says its pause is for: which ones to ask GitHub about, and no proof of anything. The core compares the
 * teams GitHub confirmed with the pause's own, so a card somebody edited can lose an answer and never lets one in.
 */
export const teamsNamedIn = (card: string): readonly string[] =>
  [...regionIn(card, PEOPLE).matchAll(MENTION)]
    .map((found) => String(found[1]))
    .filter((one) => teamOf(one) !== undefined);
