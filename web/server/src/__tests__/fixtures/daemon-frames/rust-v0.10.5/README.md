# Prime Agent v0.10.5 (Rust daemon) raw frame fixtures

Raw `daemon → client` JSONL frames from the native Prime Agent v0.10.5 daemon, in the same
layout and with the same scrubbing as the sibling [`rust-v0.10.2/`](../rust-v0.10.2/README.md) set.
Protocol is unchanged from v0.10.2: `prime-agent.daemon` / 7, schema revision 30, schema id
`protocol-7-schema-30-8e4b17c2a9f5`.

## Provenance

- Binary: GitHub release `v0.10.5` (tag commit `30cc99733d02`), asset `prime-agent-0.10.5-darwin-arm64.tar.gz`
  - tarball sha256 `6eb082c66f5259b953c38f21c72055d11942fa61372718a5eab25603247bd49c` (matches upstream `SHA256SUMS` and the R2 mirror)
  - `prime-agent` executable sha256 `4ea425a2d197bde07ac298cb697142c9a3e0a42399b274ab8a37b366b0ce5c1b` (matches `PRIME_AGENT_RUNTIME.json`)
  - other targets, archive then executable: darwin-x64 `2a19423b21e79ac45050a246a18d507db66801072437e321b1f7063c6bcf9a4b` / `3b625d5338a341a55e819819c54f15e8ace121829c75bd8edce7a019893c15ce`, linux-arm64 `8ddee5f1ed1a4443829944117509212f1294abbf0cbed22765f8a6efefaa2516` / `d69bf938a5e02e09f2df879225b6768234f810abc0684f8376a0f27e0a22ade5`, linux-x64 `b9f653f4c32e83a2270f0b52edea6a72c7bdbd1f7b5c3e64c55e75157094f3b3` / `610d957b4d5e8ff198e3b73eab85f3865fd1fccaf3483b825e130f06b2464da3`
- Started directly as `prime-agent --mode daemon --daemon-socket <scratch>` with a throwaway `HOME`/`TMPDIR`/agent dir, `PI_OFFLINE=1`, telemetry off, and no credentials. No model or provider call.
- Hello: `appVersion` `0.10.5`, `runtime.buildId` `pa-daemon-rs-0.10.5`.
- Captured 2026-11-30.

## Files

| File | Source | What it pins |
|---|---|---|
| `daemon-hello.jsonl` | live, scripted session's hello | Rust hello: schema id, `appVersion` `0.10.5`, `buildId` `pa-daemon-rs-0.10.5`. Maps to no chat events |
| `tool-execution-error.jsonl` (+ `.commands.jsonl`, `.script.json`) | live, scripted engine | create → attach → `prompt_and_wait` → `kill`. One `bash` call whose result is an error: `tool_execution_end` carries `isError:true` |
| `abort-mid-tool.jsonl` (+ `.commands.jsonl`, `.script.json`) | live scripted abort, **abort settle source-adjusted** | `abort` during a `delayMs` tool. The scripted engine sleeps that delay with `thread::sleep` and emits `AgentEnd { aborted: false }` (`crates/pa-daemon/src/engine/scripted.rs`), so a byte-for-byte capture omits `agent_end.aborted` and finishes the tool as success. The real agent loop emits `AgentEnd { aborted: true }` when the abort signal is set (`crates/pa-agent/src/agent_loop/run.rs`) and the worker forwards it only then (`crates/pa-daemon/src/worker/turn.rs`). A stopped tool result is the text `Tool execution aborted` with `details.status` `"aborted"` and `details.durationMs` (`crates/pa-agent/src/agent_loop/tool_call.rs`). This file keeps the captured envelopes and sets that payload: `agent_end.aborted` is `true`, the tool text is `Tool execution aborted`, `details.status` is `"aborted"`, and `isError` is `true`. `durationMs` is the capture's start-to-end gap, not a timer the scripted engine recorded. Reproducing the marker itself needs a real model turn, which this set does not do |
| `catalog-serving.jsonl` | **source-derived** | one `get_model_catalog` response with `serving:"hosted"` and `serving:"gateway"`. `serving` is set only by the live Prime Inference catalog (`crates/pa-types/src/ai/mod.rs` `ModelServing`), so it cannot be captured offline. Same precedent as v0.10.1 `model-catalog-changed.jsonl`. Maps to no chat events |

## Scrubbing

Scratch paths → `/fixture`, the socket path → `/tmp/prime-agent-501/daemon.sock`, home → `/home/user`,
the executable → `/opt/prime-agent/prime-agent`, and `*Token` / secret-like string fields → `<redacted>`.
