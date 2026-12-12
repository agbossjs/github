import type { PauseActor } from "@agboss/core";

/**
 * Who a comment's author is to the core: the login GitHub verified, from the acting user's own fields. No organisation is
 * claimed: a repository's owner is the container's, not the person's, and the payload names no organisation of the person.
 * The same in both modes, so a pause answered by a webhook and one answered by a poll record the same person.
 */
export const actorOf = (login: string): PauseActor => ({ id: login });
