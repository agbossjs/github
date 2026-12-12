import { PauseError } from "@agboss/core";

/** What the webhook answers GitHub when the core refuses an answer; `undefined` for an error that is the webhook's own to report (a 500). */
export function statusOfRefusal(error: unknown): { status: number; result: string } | undefined {
  if (error instanceof PauseError.Closed) return { status: 409, result: "closed" };
  if (error instanceof PauseError.UnknownPause || error instanceof PauseError.NotPaused)
    return { status: 404, result: "unknown-pause" };
  if (error instanceof PauseError.PermissionDenied || error instanceof PauseError.WrongRespondent)
    return { status: 403, result: "refused" };
  if (error instanceof PauseError.UninterpretableReply)
    return { status: 422, result: "uninterpretable" };
  return undefined;
}
