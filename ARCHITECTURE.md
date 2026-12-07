# Fleet Prime Architecture

## Purpose

Fleet Prime is Qredence's product/interface layer over a checksum-pinned stock Prime Agent runtime.

Fleet owns:

- the browser product;
- Fleet's server adapter;
- browser-safe transport contracts;
- Fleet presentation/design;
- launcher/distribution.

Prime Agent owns the execution engine.

## System overview

~~~text
Browser
   │
   │ HTTP + NDJSON + SSE
   ▼
web/app
   │
   │ shared web/protocol contracts and server-side route delegation
   ▼
web/server
   │
   │ supported Prime Agent connection / daemon API
   ▼
Pinned stock Prime Agent runtime
~~~

Additional product piece:

~~~text
packages/fleet-web
   → Fleet launcher/distribution
~~~

The browser never receives upstream runtime objects. TanStack Start route modules in `web/app` delegate server work to `web/server`; browser modules communicate through the HTTP and stream protocol.

## Package ownership

### `web/app`

Owns the TanStack Start browser product: routes, browser state, client behavior, all frontend components and styles, and product composition.

Product presentation lives under `src/features/<domain>/` (`chat`, `sessions`, `workspace`, `artifacts`, `settings`, `tools`, `dashboards`, `connectors`, `agents`) with `components/`, `hooks/`, and `lib/` owned by that domain. Shared UI lives under `src/components/`: `ui` (Base UI primitives), `openui` (generative UI), and `layout` (app chrome). Tests live in a `tests/` directory beside the owning component, hook, or helper. Shared cross-cutting hooks live in `src/hooks`, shared clients and infrastructure in `src/lib`, and route-only entries in `src/routes`. Shared Fluid motion helpers live in `src/lib/fluid`; animated product UI stays in its owning feature.

It consumes Fleet browser-safe contracts. Server-only route wrappers may depend on `web/server`, but browser code must not import Prime Agent execution-runtime packages.

The URL owns selection. `/p/$projectId` addresses a project workspace and `/p/$projectId/s/$sessionId` addresses one session (`panel` and `tab` search params carry the open side panel and agent tab). Route loaders read projects, sessions, models, and settings through TanStack Query. Browser history moves between visited sessions; changing the panel or tab updates the current entry rather than adding a new one. `/` forwards to the project used last and keeps its workspace only when no project exists yet.

### `web/server`

Owns the Fleet-to-Prime adapter boundary.

Its responsibilities include:

* Prime Agent connection/runtime access;
* session adaptation;
* HTTP handlers;
* runtime event mapping;
* browser-safe sanitization/presentation;
* replay;
* pending interactions;
* Fleet-managed presentation state;
* compatibility with the pinned runtime.

Prime Agent-specific runtime knowledge should terminate here.

`PrimeBridge` coordinates server sessions, connections, listeners, in-memory replay buffers, dialogs, and Fleet sidecars. Production sessions use the daemon-backed connection; deterministic tests use the in-process connection factory.

### `web/protocol`

Owns browser/server transport types, schemas, and compatibility vocabulary. OpenUI prompt generation and generated prompt signatures belong to `web/server`; the shared package must not pull prompt-generation code into browser imports.

The browser and server should share these types instead of reproducing wire shapes independently. Producer frame schemas are strict; browser decoding tolerates additive optional fields while validating known shapes.

### `packages/fleet-web`

Owns the published Fleet launcher/distribution.

It consumes the pinned stock Prime Agent runtime. It is not an upstream source checkout or runtime fork.

## Runtime boundary

Prime Agent is consumed as an external stock dependency.

`PRIME_AGENT_RUNTIME.json` pins both the Rust runtime under `rust.version` and the legacy TypeScript SDK release archive in its top-level fields. The Rust pin is the configured runtime for Fleet's normal launch; the TypeScript pin supports the remaining legacy SDK adapter. A configured pin is not proof of the connected daemon's version: an executable override or an already-running daemon may differ.

The Rust pin records, for each supported target (darwin-arm64, darwin-x64, linux-arm64, linux-x64), the release archive's SHA-256 and the SHA-256 of the extracted `prime-agent` executable. `ensurePrimeRuntime` (`packages/fleet-web/bin/prime-runtime.mjs`) is the single installer: the launcher calls it, and `web/server` wraps it as `ensurePrimeAgentRuntime` (`web/server/src/prime-runtime.ts`), which passes the pinned manifest. It downloads the archive from the pinned `baseUrl` and refuses it unless both digests match. It installs the binary and its packaged `prime-agent-runtime/` under `~/.prime/fleet/runtimes/<version>/<target>`. `scripts/check-prime-agent-runtime.mjs` (`pnpm run check:runtime`) validates the manifest shape in CI.

Fleet spawns that native binary directly as `prime-agent --mode daemon --daemon-socket <socket>`, or the executable named by `FLEET_PRIME_AGENT_BIN`. It never runs the npm migration launcher or the network installer (`web/server/src/daemon-runtime.ts`).

Package manifests, the workspace allow-build list, and the lockfile must remain synchronized with the TypeScript SDK pin until the legacy SDK is removed; the repository runtime check enforces the package, tarball, and lockfile relationship. Dependency keys may use `@earendil-works/pi-*` import names while resolving the matching checksum-pinned Prime Agent family tarballs—see `docs/guides/upstream-runtime.md`.

Do not hardcode the current runtime version into this document.

Engine-level changes belong upstream. Fleet adapts supported upstream capabilities at the server/product boundary rather than forking or patching the runtime inside this repository.

## Connection model

Fleet programs against a Fleet-owned connection port, `web/server/src/agent-connection-port.ts`. The port declares the connection methods Fleet actually drives, and derives their signatures from the upstream `AgentConnection` type so the two cannot drift. It is narrower than the upstream interface on purpose: the upstream connection declares far more methods for the terminal client, and implementing the unused ones as passthroughs would put unverified code on the production path.

`FleetDaemonAgentConnection` implements that port over Fleet's own protocol-7 socket client. It owns the local daemon transport, attach/reconnect, snapshot handling, cursor-based dedupe, and daemon protocol compatibility details. The in-process test adapter implements the same port, which keeps bridge behavior independent of whether the runtime is daemon-backed or a deterministic test double.

Fleet drives the Rust daemon only. A daemon is accepted when it reports the expected protocol version, schema revision, and the Rust runtime flavor (`isCompatibleDaemonHello` in `web/server/src/daemon-protocol.ts`). A TypeScript daemon is refused rather than routed down a path Fleet no longer carries. Every production session, created or resumed, attaches through `FleetDaemonAgentConnection`; the SDK's `DaemonAgentConnection` survives only in the contract-replay test harness. The reasons are recorded in [ADR 0002](docs/adr/0002-rust-daemon-cutover.md).

The server keeps runtime-specific lifecycle and mutable objects behind that seam. It may use server-only session-management operations for resume, fork, and cleanup, but those objects do not cross into `web/app` or the browser. Browser-facing state is a typed projection owned by `web/protocol`.

Connection lifecycle hooks and replacement options are used for session invalidation/replacement and re-seeding behavior. The supported connection surface keeps client behavior independent of whether the runtime is daemon-backed or an in-process test double.

Process-local capabilities such as kernel handles and executable tools remain in the server process. They are not represented as browser callbacks or serialized into the wire protocol.

Extension UI callbacks are not part of the connection port: the Rust daemon does not advertise the `extension_ui` capability, so no request can arrive to answer. Questions that do need a user decision reach the browser through Fleet's own pending-dialog projection instead.

## Request and event flow

~~~text
browser request
→ web/app route/client
→ web/server handler
→ Fleet Prime adapter
→ Prime Agent connection/daemon
→ upstream runtime events
→ Fleet event mapper
→ web/protocol event
→ browser reducer/state
→ presentation
~~~

`PrimeBridge` is the server-side coordinator in this flow. It maps upstream events to browser-safe frames, dispatches them to active listeners, and places reconnectable out-of-turn frames in the session replay buffer.

## Transport

Fleet has two complementary stream paths:

* an active turn is submitted and streamed as NDJSON; its start, deltas, tool/lifecycle frames, completion, and errors are authoritative for that request;
* SSE carries out-of-turn events, connection state, pending interactions, presentation updates, and replay for a visible session.

SSE clients provide a stream generation and sequence cursor through the supported resume parameters, using `Last-Event-ID` or its equivalent resume query. The server registers the listener before bootstrapping state, replays frames newer than the cursor when they remain available, and emits an explicit resync state when the cursor has fallen outside the in-memory buffer. The browser then hydrates the session and reconnects.

Replay buffers and pending dialog registries are process-local. Session transcripts and validated Fleet sidecars are persisted separately. A process restart therefore cannot promise replay of every missed live event; clients must use hydration/resync semantics.

The durable browser/server contract, including ordering and cursor behavior, is in `docs/reference/adapter-contract.md`.

## Presentation and privacy boundary

Fleet maps runtime information into typed browser presentation. The event mapper recursively sanitizes sensitive payload keys and converts supported lifecycle signals into controlled status summaries.

When the supported runtime provides detailed reasoning, Fleet presents it as an explicit reasoning part in live and hydrated conversations. It remains separate from assistant answer text, ordinary copy/export, unrelated payloads, and diagnostics. Some providers do not supply reasoning text; Fleet then shows no reasoning part.

Server-side mapping and sanitization own this boundary. The browser consumes protocol data, not runtime objects.

## Session ownership

Prime Agent owns the runtime session, transcript, model/provider state, queue, and daemon lifecycle.

Fleet owns the product association and server-side presentation layers. These include process-local bridge listeners, replay buffers, pending interactions, and connection state, plus validated persisted presentation sidecars for artifacts, RLM/user-bash/refinement state, and explicit Plan-mode presentations.

Hydration loads upstream messages and Fleet sidecars separately. Plan presentations are keyed to assistant message identity and are joined to browser messages without being rewritten as upstream transcript/runtime state. Sidecars are removed or re-keyed through the corresponding session deletion and fork flows.

Session/project catalogs share a read-only, bounded-concurrency projection. Resolving an inferred project association for a list does not persist it. The initial workspace project is derived in memory with a stable opaque ID until an explicit mutation persists the registry; listing does not create the registry directory or file. Summary joins skip kernel stderr diagnostics.

Fleet periodically detaches least-recently-used idle connections, targeting 64 retained sessions and expiring idle attachments after 30 minutes (maintenance runs every minute). Requests, scoped stream subscriptions, runtime operations, background dashboard settlement, pending dialogs, child activity, and unsettled/failed presentation writes retain their sessions. The daemon's supported state is checked before detaching; unknown or busy state prevents eviction. These are an idle-cache target and TTL, not an admission limit on active work or a daemon-worker limit. Detachment never aborts or terminates the upstream session and never deletes transcripts, sidecars, or project assignments. A later attach hydrates saved state with a new stream generation.

Replay buffers retain at most 500 frames and an estimated 1 MiB of serialized UTF-8 payload per channel. This estimate is not a total JavaScript heap limit. Oversized frames invalidate older replay and require hydration; the sequence high-water mark still advances so SSE clients can recover without repeating the same overflow.

## Configuration and credentials

Fleet product configuration owns project/session presentation and server behavior. Prime Agent owns runtime/provider configuration and execution semantics. Environment credentials are consumed only by the server/runtime process.

External inference services follow the same rule as credentials: optional, server-only, off by default, and never a browser dependency. A handler calls the service from `web/server` and returns a typed projection to the browser; the client package and its key never enter the client bundle.

Browser-visible settings are an explicit, sanitized projection. A secret must not cross into browser state merely because the server or runtime can access it.

## Dependency direction

The intended workspace direction is:

~~~text
web/app ───────────────→ web/protocol
  │
  └─server-only route delegation─→ web/server ──→ web/protocol
                                      │
                                      ▼
                          Prime Agent supported runtime/daemon API
~~~

`packages/fleet-web` is the launcher/distribution boundary and consumes the stock runtime and packaged Fleet output.

Prohibited directions:

* browser code in `web/app` must not import `prime-agent`, `@earendil-works/pi-agent-core`, `@earendil-works/pi-ai`, or equivalent execution-runtime packages;
* runtime-specific implementation must remain in `web/server`;
* shared browser/server wire types belong in `web/protocol`;
* Fleet must not add an upstream Prime Agent source tree or duplicate daemon/core runtime behavior.

## Architectural invariants

* Fleet does not vendor or patch Prime Agent.
* Prime Agent is the upstream execution engine; Fleet is the product/interface layer.
* `web/server` is Fleet's Prime Agent adapter.
* Browser packages do not import the execution runtime.
* `web/protocol` owns browser/server transport shapes.
* Stock-runtime references remain aligned with `PRIME_AGENT_RUNTIME.json`.
* Runtime-specific mutable objects and executable callbacks do not cross the browser boundary.
* When supplied by the runtime, reasoning is an explicit conversation part, separate from assistant answer text and ordinary copy/export. Fleet shows no reasoning part for providers that do not supply it.
* Typed runtime signals are preferred over inference from generated text.
* Optional protocol behavior uses explicit capability/version semantics when compatibility requires it.
* Replay/resync guarantees match the actual server state lifetime.
* Fleet-managed sidecars/presentation state must not pretend to be upstream transcript/runtime state.

## Validation architecture

Architectural correctness is protected through:

* TypeScript;
* Oxfmt and Oxlint;
* runtime-manifest verification;
* the browser/runtime import-boundary check, plus the temporary `web/server` legacy-SDK guard (R1b);
* deterministic Vitest tests;
* rendering checks;
* package/installer checks;
* release checks.

Code, types, tests, manifests, and executable checks remain authoritative when this document and implementation diverge.
