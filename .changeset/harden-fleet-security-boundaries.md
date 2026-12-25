---
"@qredence/fleet": patch
---

Harden Fleet's settings and credential writes against concurrent lock reclamation, isolate local fixture recording, reject unexpected TypeSafe redirects, and restrict release/runtime transfers to their intended destinations. An interrupted writer's new lock can be reclaimed safely; if upgrading with a legacy lock file left behind, stop all Fleet writers before removing that file.
