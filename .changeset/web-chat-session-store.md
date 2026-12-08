---
"@qredence/fleet": patch
---

Main and subagent chats now use the same streaming state logic. A recovered reply continues in the original assistant bubble, and a late reply from one subagent no longer overwrites the transcript of another.
