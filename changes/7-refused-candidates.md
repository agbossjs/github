---
section: Added
issue: 7
---

**A poll skips the comments the core refused** (agbossjs/github#7, agbossjs/agboss#1569, #1628): every polled outcome names its comment (`candidateId`, the comment's id), so the core remembers the refusal of a person who may not answer, and the next poll of that pause (`ask.refusedCandidateIds`) offers the other comments — a refused reply no longer hides an older one that may be answered. The poll still turns through the remaining candidates by its number. No change for applications that do not use `poll`.
