---
"@qredence/fleet": patch
---

The web app now keeps the open project, session, and side panel in the URL. Sessions have shareable links (`/p/<project>/s/<session>`), browser back and forward move between the sessions you visited, and reloading or sharing a link restores the same session and open panel instead of starting a new chat. `/` opens the project you used last, and an unknown session or project redirects to a real one instead of failing.

Behind the scenes the app also dropped redundant client directives and manual memoization, moved tests next to their suites, split oversized modules, and grouped product code into feature folders. There is no visual change.
