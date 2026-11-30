---
"@qredence/fleet": patch
"@prime-agent/web-protocol": patch
"@prime-agent/web-server": patch
"@qredence/web": patch
---

Fleet now installs Prime Agent 0.10.5. Sessions and the daemon protocol are unchanged (protocol 7, schema revision 30). The first launch downloads the new runtime once.

Prime Inference models show whether they run on Prime's clusters or through the Prime gateway. Stopping a turn marks a tool that was still running as cancelled, including one the daemon finished as an aborted tool, and keeps a single abort notice. `/skill:name` works anywhere in a message. Skill slash commands, including ones the running session advertises, follow the Skill slash commands switch. Discovery diagnostics still show when that switch is off.
