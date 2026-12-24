---
section: Fixed
issue: 9
---

**An answer that another instance can take is not acknowledged** (agbossjs/github#9, agbossjs/agboss#1628): during a rolling deployment the build that gets a comment may not know the pause's channel. The webhook answers `500`, the delivery can be sent again, and the person is asked to comment again in a few minutes. Needs the core of agbossjs/agboss#1832.
