---
section: Fixed
issue: 9
---

**An answer nobody can check now is not acknowledged at once, and never lost in silence** (agbossjs/github#9, agbossjs/agboss#1628, agbossjs/agboss#1614): during a rolling deployment the build that gets a comment may not know the pause's channel, and a `permitAnswer` or an interpreter may fail. The webhook answers `500`, the delivery can be sent again, and the person is told to look at the card. A comment that still fails when it is five minutes old, for any reason, gets a `200` (`unconfirmed`), `onError` is told, and so is its writer. No text says any more that a failed answer was not recorded: it may be. Needs the core of agbossjs/agboss#1832.
