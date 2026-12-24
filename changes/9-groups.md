---
section: Added
issue: 9
---

**A pause can be assigned to a GitHub team, and one webhook can serve every tenant** (agbossjs/github#9, agbossjs/agboss#1628): `{ group: "org/team-slug" }` is mentioned on the card, and GitHub is asked at each answer whether the person is an active member. A lookup that fails makes no member, and the person is asked to comment again. It needs "Members: read" of the organisation (`read:org` for a classic token). `GitHubReadPort` has a new method, `isTeamMember`, and `reader` of the webhook needs it. A plain text is always a person: a team in it is no longer mentioned. `githubWebhookListener` takes `allTenants: true`, for an application with a `tenantContext`; there it or `resolveTenantId` is needed, or the core refuses the lookup. Needs the core of agbossjs/agboss#1832.
