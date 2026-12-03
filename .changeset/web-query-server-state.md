---
"@qredence/fleet": patch
---

Session and project lists now share one cache. Renaming or deleting a session updates that list immediately, and a failed rename puts the previous list back. The agents page and the workspace stay in sync, and switching sessions no longer reloads every project.
