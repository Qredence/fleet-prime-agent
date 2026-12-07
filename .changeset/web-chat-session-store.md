---
"@qredence/fleet": patch
---

Chat streaming state now moves through a single per-session store instead of a set of mirrored hooks, so a streamed reply can no longer be applied against a stale copy of the transcript. Internally the chat feature gains a `model/` layer with a reducer that owns message, queue, presentation, and status state in one place; behavior is unchanged.
