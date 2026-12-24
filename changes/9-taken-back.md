---
section: Security
issue: 9
---

**A comment that was taken back is not recorded by a later redelivery** (agbossjs/github#9, agbossjs/agboss#1628): when an answer could not be recorded and somebody pressed Redeliver later, the delivery's old text was recorded, also when its writer had deleted or edited the comment since. A delivered comment that is more than ten seconds old is now read from GitHub again, and counts only when it is there and unchanged.
