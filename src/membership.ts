import type { Clock, PauseActor } from "@agboss/core";
import { verifiedActor } from "@agboss/core/channel-transport";
import type { Milliseconds } from "@agboss/core/units";
import { actorOf } from "./actor.js";
import type { GitHubReadPort } from "./github-read-port.js";
import { teamOf } from "./team.js";

/** The person with the teams GitHub confirmed; `isUnchecked`: it confirmed none, and of one it did not say. */
export interface Membership {
  readonly actor: PauseActor;
  readonly isUnchecked: boolean;
}

/** How GitHub is asked: by whom, until when, and who hears of a lookup that failed. */
export interface MembershipLookup {
  readonly reader: Pick<GitHubReadPort, "isTeamMember">;
  readonly signal: AbortSignal;
  readonly onError?: ((error: unknown) => void) | undefined;
}

/** Whether GitHub lists `login` in the team now; `undefined`: it did not say, which is no membership. */
async function isMember(
  { reader, signal, onError }: MembershipLookup,
  login: string,
  group: string,
): Promise<boolean | undefined> {
  const team = teamOf(group);
  if (team === undefined) return false;
  try {
    return await reader.isTeamMember({ ...team, login, signal });
  } catch (error) {
    onError?.(error);
    return undefined;
  }
}

/**
 * The person as the core takes them: proven a member of those `groups` that GitHub lists them in at this moment. Nothing is
 * remembered between two answers, and a lookup that fails, takes too long or is not allowed proves nothing.
 */
export async function membershipOf(
  lookup: MembershipLookup,
  login: string,
  groups: readonly string[],
): Promise<Membership> {
  const person = actorOf(login);
  if (groups.length === 0) return { actor: person, isUnchecked: false };
  const found = await Promise.all(groups.map((group) => isMember(lookup, login, group)));
  const proven = groups.filter((_, index) => found[index] === true);
  return {
    actor: verifiedActor(person, { groups: proven }),
    isUnchecked: proven.length === 0 && found.includes(undefined),
  };
}

/** Runs `work` with a signal that aborts after `limit` on `clock`. */
export async function withDeadline<TResult>(
  clock: Pick<Clock, "sleep">,
  limit: Milliseconds,
  work: (signal: AbortSignal) => Promise<TResult>,
): Promise<TResult> {
  const deadline = new AbortController();
  const finished = new AbortController();
  void clock.sleep(limit, finished.signal).then(() => {
    deadline.abort();
  });
  try {
    return await work(deadline.signal);
  } finally {
    finished.abort();
  }
}
