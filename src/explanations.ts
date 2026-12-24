import { lostTextOf, type Verdict } from "./answer-refusal.js";
import { issueKeyOf } from "./issue-ref.js";
import type { Addressee, PersonTeller } from "./person-teller.js";
import { SaidNotes } from "./said-notes.js";

/** How many different reasons a person is told for one request. */
const MOST_REASONS = 3;

/**
 * Tells people what became of their comments, each reason once for a person and a request and no more than `MOST_REASONS`
 * of them, so that a robot with an account like a person's cannot keep the bot talking.
 */
export class Explanations {
  readonly #lost = new SaidNotes();
  readonly #explained = new SaidNotes();

  constructor(private readonly teller: PersonTeller) {}

  /** Says why the words were not taken; `about`: the request, or the thread when none is known. */
  explain(person: Addressee, about: string, { result, text = "" }: Verdict): void {
    const own = `${person.login} ${about}`;
    const reason = `${own} ${result}`;
    const place = Array.from({ length: MOST_REASONS }, (_, n) => `${own} #${String(n)}`).find(
      (one) => !this.#explained.has(one),
    );
    if (place === undefined || this.#explained.has(reason)) return;
    const keys = [reason, place];
    for (const key of keys) this.#explained.add(key);
    this.teller.tell(person, text, () => {
      for (const key of keys) this.#explained.remove(key);
    });
  }

  /** Asks to comment again, once for the person and the request in this outage; `pauseId` absent: only the thread is known. */
  tellLost(person: Addressee, pauseId: string | undefined, error: unknown): void {
    const thread = `${person.login} ${issueKeyOf(person.issue)}`;
    const ask = pauseId === undefined ? thread : `${person.login} ${pauseId}`;
    if (this.#lost.has(ask) || this.#lost.has(thread)) return;
    this.#lost.add(ask);
    this.teller.tell(person, lostTextOf(error), () => {
      this.#lost.remove(ask);
    });
  }

  /** An answer was recorded: the outage is over. */
  recovered(): void {
    this.#lost.clear();
  }
}
