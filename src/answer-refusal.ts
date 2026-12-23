import { PauseError, ValidationError } from "@agboss/core";

/** What became of an answer, and what the person is told of it (nothing: the card says it). */
export interface Verdict {
  readonly status: number;
  readonly result: string;
  readonly text?: string;
}

export const CLOSED: Verdict = {
  status: 200,
  result: "closed",
  text: "This request is already answered or closed.",
};
/** A 4xx is what the core's transport contract asks for here; GitHub does not send a refused delivery again. */
const REFUSED: Verdict = {
  status: 403,
  result: "refused",
  text: "You may not answer this request.",
};
const UNREAD: Verdict = {
  status: 200,
  result: "uninterpretable",
  text: "I could not read that as an answer.",
};
const UNFIT: Verdict = {
  status: 200,
  result: "not-taken",
  text: "This request does not take that answer.",
};

const REFUSALS = [
  [PauseError.Closed, CLOSED],
  [PauseError.NotPaused, CLOSED],
  [PauseError.UnknownPause, CLOSED],
  [PauseError.PermissionDenied, REFUSED],
  [PauseError.WrongRespondent, REFUSED],
  [PauseError.UninterpretableReply, UNREAD],
  [PauseError.ChannelInterpreterMissing, UNFIT],
  [ValidationError.DtoInvalid, UNFIT],
] as const;

/** The core's refusal of an answer that no redelivery can mend; `undefined` for a failure that one may (a 500). */
export const refusalOf = (error: unknown): Verdict | undefined =>
  REFUSALS.find(([kind]) => error instanceof kind)?.[1];
