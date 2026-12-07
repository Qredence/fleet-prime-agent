---
"@qredence/fleet": patch
---

Chat streaming state now moves through a single per-session store instead of a set of mirrored hooks, so a streamed reply can no longer be applied against a stale copy of the transcript. All chat state (messages, queue, presentation, labels, status) is owned by one reducer; SSE frames, message sends, and session recovery all commit through it. Replayed frames during stream recovery now continue the same assistant bubble instead of leaving a stray duplicate, and the large streaming/messaging hooks are split into focused modules. The chat panel now receives its state through three contexts (transcript, runtime, actions) instead of a 20-prop pass-through, so the composer stops re-rendering on every streamed token. Behavior is otherwise unchanged.
