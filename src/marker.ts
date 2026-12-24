/**
 * The hidden lines a card carries. They are HTML comments: invisible on the page, readable in the API.
 * `agboss-pause` opens the card and says which pause it is; `agboss-delivery` lines remember the notices already
 * applied (one edit per `deliveryId`, however often a notice is redelivered).
 */

const PAUSE_ID = /^[0-9a-f]{32}$/u;
const OPENING = /^<!-- agboss-pause:([0-9a-f]{32}) -->/u;
const DELIVERY = /<!-- agboss-delivery:([A-Za-z0-9_.:-]{1,128}) -->/gu;

/** How many delivery ids a card remembers: the newest ones; a notice older than that is no redelivery. */
const REMEMBERED_DELIVERIES = 32;

/** Whether `text` is a pause id as the core makes them (32 lowercase hex characters). */
export const isPauseId = (text: string): boolean => PAUSE_ID.test(text);

export const openingOf = (pauseId: string): string => `<!-- agboss-pause:${pauseId} -->`;

/** What a comment to a person opens with. */
export const NOTE_OPENING = "<!-- agboss-note -->";

/** Whether the channel wrote this comment: with a personal token GitHub names a person as its author, and it still answers nothing. */
export const isOwnComment = (body: string): boolean => body.startsWith("<!-- agboss-");

/** The pause a card opens with its marker; `undefined` for a body that is no card (the marker must be the very first thing). */
export function pauseIdOfCard(body: string): string | undefined {
  return OPENING.exec(body)?.[1];
}

/** The delivery ids a card remembers, oldest first. */
export const deliveriesOf = (body: string): readonly string[] =>
  [...body.matchAll(DELIVERY)].map((found) => String(found[1]));

/** Whether a card has already applied the notice of `deliveryId`. */
export const hasDelivery = (body: string, deliveryId: string): boolean =>
  deliveriesOf(body).includes(deliveryId);

/** The card with `deliveryId` remembered (and the oldest ones forgotten past the limit). */
export function withDelivery(body: string, deliveryId: string): string {
  const kept = [...deliveriesOf(body), deliveryId].slice(-REMEMBERED_DELIVERIES);
  const bare = body.replace(DELIVERY, "").trimEnd();
  const trailer = kept.map((id) => `<!-- agboss-delivery:${id} -->`).join("\n");
  return `${bare}\n\n${trailer}\n`;
}

/** Whether a notice's delivery id can be kept in a marker; one that cannot is never trusted to dedupe. */
export const isRememberable = (deliveryId: string): boolean =>
  /^[A-Za-z0-9_.:-]{1,128}$/u.test(deliveryId);

/** The text between `<!-- agboss-<name> -->` and `<!-- /agboss-<name> -->`, replaced; the card unchanged when it has no such region. */
export function withRegion(body: string, name: string, text: string): string {
  const open = `<!-- agboss-${name} -->`;
  const close = `<!-- /agboss-${name} -->`;
  const start = body.indexOf(open);
  const end = body.indexOf(close, start);
  if (Math.min(start, end) < 0) return body;
  return `${body.slice(0, start + open.length)}${text}${body.slice(end)}`;
}

/** The text of a card's region; empty when it has none. */
export function regionIn(body: string, name: string): string {
  const open = `<!-- agboss-${name} -->`;
  const start = body.indexOf(open);
  const end = body.indexOf(`<!-- /agboss-${name} -->`, start);
  return Math.min(start, end) < 0 ? "" : body.slice(start + open.length, end);
}

/** A region as a card writes it. */
export const regionOf = (name: string, text: string): string =>
  `<!-- agboss-${name} -->${text}<!-- /agboss-${name} -->`;
