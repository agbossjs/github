/** A team of an organisation, as a pause names it: `{ group: "org/team-slug" }`. */
export interface GitHubTeamRef {
  readonly org: string;
  readonly slug: string;
}

const TEAM = /^([A-Za-z0-9][A-Za-z0-9-]{0,38})\/([A-Za-z0-9][A-Za-z0-9_-]{0,99})$/u;

/** The team a group names; `undefined` for a text that names none: nobody is of it, and GitHub is not asked. */
export function teamOf(group: string): GitHubTeamRef | undefined {
  const match = TEAM.exec(group);
  if (match === null) return undefined;
  // Stryker disable next-line StringLiteral: TEAM's group 1 always matches when TEAM matches
  const [, org = ""] = match;
  // Stryker disable next-line StringLiteral: TEAM's group 2 always matches when TEAM matches
  const [, , slug = ""] = match;
  return { org, slug };
}
