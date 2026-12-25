# Changelog

## 0.13.16

### Patch Changes

- e8ad3db: Harden Fleet's settings and credential writes against concurrent lock reclamation, isolate local fixture recording, reject unexpected TypeSafe redirects, and restrict release/runtime transfers to their intended destinations. An interrupted writer's new lock can be reclaimed safely; if upgrading with a legacy lock file left behind, stop all Fleet writers before removing that file.

## 0.13.15

### Patch Changes

- b4b3e80: Fix fresh npm 12 installs by packaging Fleet's pinned legacy SDK dependencies with the release. No npm configuration changes are required.

## 0.13.14

### Patch Changes

- a561a67: Dashboard generation follows the newer OpenUI library guidance. Headline numbers are not repeated, an in-progress period is labeled and drawn dashed, titles and dates stay plain, and a filter appears only when a tool can apply it. Compare toggles, untitled sections, reference-line labels, and table delta columns follow the updated component descriptions. Chat and dashboard motion uses Motion 15: sidebar and preview-rail layout transitions load on demand, and a control that is leaving the screen no longer accepts clicks.
- a561a67: Chat OpenUI blocks that do not parse are repaired when the message settles. The repair button remains when that repair cannot run. A dashboard appears on the board while it is still being built, and a cloud dashboard includes a Sources control for the figures it charts.

## 0.13.13

### Patch Changes

- Refresh the dependency pins used by Fleet's workspace build. The legacy Prime Agent SDK pin is unchanged, so this release does not resolve the separate transitive dependency issue in fresh npm installs.

## 0.13.12

### Patch Changes

- eff5d80: The web app now keeps the open project, session, and side panel in the URL. Sessions have shareable links (`/p/<project>/s/<session>`), browser back and forward move between the sessions you visited, and reloading or sharing a link restores the same session and open panel instead of starting a new chat. `/` opens the project you used last, and an unknown session or project redirects to a real one instead of failing.

   Behind the scenes the app also dropped redundant client directives and manual memoization, moved tests next to their suites, split oversized modules, and grouped product code into feature folders. There is no visual change.

- 75e1218: Main and subagent chats now use the same streaming state logic. A recovered reply continues in the original assistant bubble, and a late reply from one subagent no longer overwrites the transcript of another.

## 0.13.11

### Patch Changes

- 49a68fc: Keep clicks between settings cards from activating nearby controls.
- de81e4d: Artifacts and Session open from the chat tabs, in the conversation column. Switching to either tab keeps your draft, and the Focus chat shortcut returns to the composer. The side panel keeps Workspace, Dashboards, and Subagents.
- de81e4d: The sidebar uses the Qredence name in its header. Its footer has one row of icon links for Twitter, Discord, the Fleet Prime repository on GitHub, and Documentation.
- de81e4d: Open Settings directly from the sidebar footer. The Fleet version now appears beside the Qredence dropdown.
- de81e4d: Settings now puts the model list and skill discovery first. Provider transport lives under Advanced, and discovered skills have compact rows with a preview for their full description and metadata.
- de81e4d: The Workspace file tree omits the Diagnostics section. New-chat and follow-up suggestions use the same padding, and the sidebar shows the Qredence logo.

## 0.13.10

### Patch Changes

- 227f47b: Plan steps continue to come from the structured plan. The unused freeform checklist parser is gone.
- c7a15cf: Typing with an IME no longer sends the composer, a rename, or a settings row when you confirm a character with Enter. Dialogs and switches open instantly when reduced motion is on, and a dialog keeps a visible focus ring. The saved light or dark theme is applied before the first paint, including dashboard cards. A skip link jumps to the conversation. Closed tool and reasoning sections stay findable in the page. Dashboard tables keep their headers visible while scrolling and stack into labeled cells in a narrow card. Checkbox, switch, and slider controls have a larger touch target. Text in the interface follows the operating system's text size.
- 5d5f8bf: Dialogs fade with CSS, so reduced motion turns the animation off with the rest of the page. Dashboard tables keep the same sticky headers and stacked cells, and control text still follows the system text size.
- c6376a8: Session and project lists now share one cache. Renaming or deleting a session updates that list immediately, and a failed rename puts the previous list back. The agents page and the workspace stay in sync, and switching sessions no longer reloads every project.
- 23095fa: The conversation is a single landmark, so Skip to conversation lands in the chat. A folder that stays closed no longer shows its children. Narrow data tables keep their sort controls. Removing a project takes its sessions out of the list immediately, and a failed removal puts them back. Replacing a session the server no longer accepts updates the project list. Refreshing or rewinding the session tree keeps the latest tree, and a failed refresh stays on the panel. If the saved theme cannot be read, the page follows the system appearance.

## 0.13.9

### Patch Changes

- 2604124: Fleet now installs Prime Agent 0.10.5. Sessions and the daemon protocol are unchanged (protocol 7, schema revision 30). The first launch downloads the new runtime once.

   Prime Inference models show whether they run on Prime's clusters or through the Prime gateway. Stopping a turn marks a tool that was still running as cancelled, including one the daemon finished as an aborted tool, and keeps a single abort notice. `/skill:name` works anywhere in a message. Skill slash commands, including ones the running session advertises, follow the Skill slash commands switch. Discovery diagnostics still show when that switch is off.

## 0.13.8

### Patch Changes

- c74145d: The message field keeps its background when the pointer is over it, so the conversation no longer shows through the composer.
- c74145d: New dashboards use the OpenUI dashboard library 1.0 and still chart the figures already in the reply. Previously saved dashboards reopen without needing to be recreated.

   The web app also picks up current Vite, Vitest, TanStack Query and Start, Motion, Lucide, Recharts, Streamdown, and Playwright releases.

## 0.13.7

### Patch Changes

- b2c57bd: <!-- coderabbit-ai-generated:v1 -->

   Fix browser slash commands for prompts, copying replies, forking sessions, and OpenUI attachments. Report new-session failures, keep command results in their originating session, preserve streaming replies across session resets, highlight keyboard-selected options, and keep command discovery available when a session cannot resume.

- 128b62e: <!-- coderabbit-ai-generated:v1 -->

   Keep session selection stable during startup and recovery, retry transcript resyncs without losing replay, preserve separate Bash outputs, and improve slider keyboard focus. Validate optional chat part fields before rendering.

- 380c55e: <!-- coderabbit-ai-generated:v1 -->

   Send unsupported browser slash commands as chat turns and copy the latest agent reply while skipping local command responses.

## 0.13.6

### Patch Changes

- b6834b5: Simplify the Fleet web workspace, including settings, panel navigation, and chat stream state, while preserving existing controls and workflows. Closing a side panel drops it after the slide, and a session that is still recovering no longer fails the project list.

## 0.13.5

### Patch Changes

- 777142e: Move component tests into a `tests` directory next to each component. No user-facing runtime behavior changes.

## 0.13.4

### Patch Changes

- 0c430df: Remove unused internal exports, types, and helpers identified during Knip cleanup. No user-facing runtime behavior changes.

## 0.13.3

### Patch Changes

- 878a2c3: Keep OpenUI prompt generation on the server and validate streamed event shapes without rejecting future additive fields. Standardize API error messages and codes while retaining compatibility with older error payloads, dashboard interpreter errors, and terminal sign-in guidance.
- 62c599e: Reject session commands, resume requests, and other session-scoped operations when their project is no longer registered, including sessions already open in Fleet. Resource discovery no longer reads runtime snapshots from inaccessible sessions. Require request-aware origin guarding for API handlers while preserving existing local-client access.
- b917d3a: Make session and project listing read-only, share consistent session summaries, and limit concurrent sidecar reads without loading kernel diagnostics.
- 0a789c5: Reclaim idle Fleet connections and cap replay payloads while preserving active work and saved conversations. Reopening a detached session hydrates its saved messages and presentation; replay gaps trigger recovery instead of retaining oversized frames.

## 0.13.2

### Patch Changes

- 0424f78: Refresh bundled React and web dependencies. The minimum supported Node.js version remains 22.12.0.

## 0.13.1

### Patch Changes

- 4b0672a: Chat replies now use Fluid Functionalism typography, with consistent headings, lists, tables, and code styling. Prose follows the interface density preference, using a smaller scale and tighter spacing in compact mode while keeping embedded code controls independent.

   The composer Agent and model/reasoning selectors also follow Fluid's body type scale at the active interface density.

   Simplified the model picker to name-only rows, removed model icons, and made composer attachment and slash-command actions ghost buttons. Long model names truncate to keep the composer controls accessible on narrow screens, with the full name available on hover.

   Composer command suggestions now use compact, single-line rows with inline descriptions and quieter group labels.

   The chat surface behind the composer is transparent; the composer retains its own filled background.

   Messages now scroll behind the filled composer, with transparent surroundings and bottom clearance that follows the composer height.

- 4b0672a: Tightened the web UI component library and unified corner radii.

   - Controls now follow the documented concentric radius ladder: chips, buttons, inputs and list rows use the 8px inner step, cards and dialogs the 16px shell step, while the composer keeps its 24px surface. This removes the accidental pill-shaped look on standard controls, along with the unused "pill" shape variant behind it.
   - The model and mode selector in the composer no longer stretches to full pill width: it stays compact, truncates long model names, and shows the full name on hover.
   - The reasoning-effort slider in the model picker no longer shows its label and value on background-colored patches that clash with the popover surface; the text now sits seamlessly on the popover while still covering the step dots behind it.
   - Status chips (tool approvals, project dialogs, image generation) now use the shared Badge, and error boxes use the shared Alert, so colors, spacing and radii stay consistent everywhere.
   - Loading spinners now respect the reduced-motion preference.
   - Removed large amounts of dead UI code (unused card, breadcrumb, tabs, select, table, dialog and slider variants), shrinking the app bundle and making the primitives faster to load.

## 0.13.0

### Minor Changes

- 8df272c: Reorganize settings around Fleet preferences, Prime Agent configuration, and integrations. Search individual controls, preserve unsaved drafts between sections, and choose whether runtime configuration saves to user defaults or the current project. Configuration saves and cancellation now operate within their section, with clear reload and new-session guidance.

   Browse skill descriptions, provenance, and available session loading status. Configure MCP servers with validated argument and environment rows, explicit duplicate replacement, readable connection states, and terminal sign-in guidance shared with Connectors.

   Unify focus colors, density, loading and error components, and responsive spacing across chat, sessions, workspace, artifacts, Agents, dashboards, and generated UI. Apply the saved theme consistently when opening standalone product pages.

### Patch Changes

- 8df272c: Align compact shell headers with Fluid controls, keep chat panel offsets responsive to density, and consolidate workspace and media styling around shared CSS tokens. Remove the unused legacy diff-rendering dependency.
- 8df272c: Consolidate the web UI around Fluid Functionalism (`@fluid`) and Base UI primitives with standard Tailwind typography tokens, remove legacy component wrappers and duplicate tool renderers, and move non-UI hooks and helpers into `src/hooks/` and `src/lib/`.

   Keep switches responsive to clicks and taps, and preserve readable destructive button colors when switching between light and dark themes.

- 91dda3c: Update hono, @hono/node-server, and basic-ftp to patched releases that address dependency security vulnerabilities.

## 0.12.2

### Patch Changes

- 9446053: The composer has an attach control again. The composer's `+` menu was reachable but the file-attachment button had been dropped from the toolbar, so the plumbed-through attach action could not be triggered from the UI. A paperclip button now sits beside `+`, opens the same attach flow, and is disabled while a turn is running. Attached images render as design-system attachment chips, so they are slightly smaller than the previous 64px tiles.

   Composer pickers select the same way every other dialog does. The mode, model, and effort pickers are now built on the shared popover and radio-group primitives, which means the trigger correctly announces itself as opening a dialog, arrow keys move through the mode list and update the selection, and the popup closes on the standard outside press and Escape. Previously the model picker announced itself as a combobox over a dialog, and the mode picker required Home and End to jump between options.

   No change to what the composer sends, how drafts are kept, or how ghost text behaves.

- 9446053: Simplify the chat composer around shared input and attachment controls while preserving commands, workspace references, inline suggestions, model selection, and streaming actions.

   Keep composer actions consistently sized and the send icon legible in both themes.

   Keep keyboard command selection aligned with grouped menus, honor disabled suggestions, and allow the model picker to open without externally controlled state.

   Discard cancelled intent responses so disabling routing cannot restore an old cached execution decision.

## 0.12.1

### Patch Changes

- b83bd57: The packaged web client is compiled with the React Compiler. Repository lint and format now use Oxlint and Oxfmt instead of Biome. No change to chat, settings, or tool behavior is intended.
- b7af7d3: `openUISyntaxVersion` is gone. Every OpenUI turn receives the current-catalog prompt, including callers that previously received the legacy prompt by default. A request that still sends `openUISyntaxVersion` is rejected.

   `ChatToolPart.error` is no longer validated as an error envelope. The server still sends an envelope.

   A presentation saved while the previous write was finishing is now persisted. That save could previously be acknowledged and then dropped. A Thinking or Fleet reasoning part is no longer shown as a nested tool trace. A failed composer-intent save reports the HTTP error instead of quietly reverting the Settings toggle. Provider, MCP, and full model-catalog requests wait until Settings is opened.

## 0.12.0

### Minor Changes

- 2627e66: Add dashboards as attachments that open in the side panel.

   Ask for a dashboard and Prime Agent researches it with its normal tools. OpenUI only lays out the figures that reply already stated. The message shows an attachment. Opening it draws the board in the Dashboards tab. A dashboard of this chat still reads this conversation's own activity.

   Add a Thesys API key under Settings → Dashboards to let OpenUI Cloud build and edit the board instead. The key stays on the server. `THESYS_API_KEY` and `FLEET_DASHBOARD_MODEL` supply the key and model when Settings has not saved one. A board keeps the mode that created it.

### Patch Changes

- 927a2f2: Configuring a publishable OpenUI browser key sends render diagnostics to Reliability Monitoring. Events are sent without response text.

## 0.11.3

### Patch Changes

- 25a84fe: Thought stays split when a tool runs between reasoning steps. Consecutive reasoning in the same stretch still opens as one Thought.

## 0.11.2

### Patch Changes

- 57fa51e: Refuse runtime downloads that are not on the pinned Fleet release host, and keep launcher static files inside the packaged client directory.

## 0.11.1

### Patch Changes

- 6225a65: <!-- coderabbit-ai-generated:v1 -->

   Custom provider model drafts are included when saving, and Enter respects input method composition.

- 6225a65: Large custom provider model catalogs (for example Command Code with 95+ models) no longer fail Fleet validation and disappear from Settings → Providers.

   Custom provider editing now uses a searchable model list with progressive “Load more” paging instead of a single comma-separated field, so big catalogs stay manageable without hitting the old 64-model wire cap.

## 0.11.0

### Minor Changes

- baebc6f: OpenUI: fix the integration and use more of the language.

   Fixed:

   - The component library now declares `Root` as its entry component, so a
     generated program without a `root` statement renders the first root-component
     call with a `no-root` warning instead of rendering nothing.
   - `Button`'s action prop is a typed `ActionExpression | string` instead of
     `any`, so the generated prompt teaches `@ToAssistant(...)` and `Action([...])`
     on it and the JSON schema exposes the action contract.
   - Generated OpenUI programs can now call Fleet data. `Query(...)` runs through a
     read-only tool surface (`workspace_tree`, `list_sessions`, `list_resources`,
     `session_stats`) backed by Fleet's existing server handlers. The prompt no
     longer documents `Mutation`, because no write tool exists.
   - `DataTable` no longer throws when a query is still loading (null rows), and a
     column key that the rows do not carry renders a visible placeholder instead of
     a blank cell that looks like missing data.
   - The OpenUI devtools toggle is hidden again; its stylesheet rule matched a
     label the installed devtools no longer emits.

   Added:

   - Components: `Tabs`, `Accordion`, `TextArea`, `Slider`, `Steps`,
     `KeyValueList`, `Empty`, `Skeleton`, `Image`.
   - Client functions: `@Duration`, `@Bytes`, `@Tokens`, `@Percent`,
     `@ShortPath`.
   - Component groups in the prompt so the signature list is navigable.
   - A typed `@OpenPanel` action.
   - OpenUI form state now survives reload and session switches, stored with
     OpenUI's own message format.
   - The Repair action sends structured parser errors (statement, component, hint)
     instead of a generic retry.

   Changed:

   - `@openuidev/react-ui` was only a stylesheet import with no component
     consumers; it is no longer a dependency.

   OpenUI reads retain the selected project. Stored forms match their program, are removed on session deletion, and are pruned by save time. Legacy clients retain the 0.x prompt until they declare 1.x support.

## 0.10.5

### Patch Changes

- ee0f066: Polish small chat and sidebar rough edges

   - A tool you stop mid-run now shows "Cancelled" instead of "Failed".
   - Enter submits the rename dialogs for sessions and projects.
   - Untitled sessions show "New chat" in the sidebar instead of a raw session-id prefix.
   - A subagent thread keeps one replay cursor across session resets, so a reset reloads it instead of replaying a stale stream.
   - Clicking a side-panel tab switches to it instead of closing the panel.
   - On narrow screens the panel launcher switches to its dropdown when its tabs don't fit, and the New chat button no longer overlaps it.
   - On phones the Main and Activity header tabs show just their icons, with the name in a tooltip, instead of cut-off labels.

## 0.10.4

### Patch Changes

- 4105939: Polish thinking episodes, side panels, and CPython labels

   - Each thinking stretch in a turn stays its own Thought row instead of growing one collapsible after tools run.
   - Long Thoughts split into paragraphs as blank lines arrive, so Activity and the transcript stay readable.
   - Kernel cells, REPL, and tool traces say CPython instead of IPython; the wire protocol is unchanged.
   - The Subagents panel fills its body and scrolls inside it, and agent tabs can use a bit more width for longer names.
   - The Projects sidebar label lines up vertically with its actions.

## 0.10.3

### Patch Changes

- eaef08e: Fleet now installs Prime Agent 0.10.2, the latest stock Rust runtime. It brings upstream fixes for Google, Azure OpenAI, Bedrock and Anthropic providers, MCP OAuth issuers with a trailing slash, and stuck Python cells. The protocol is unchanged, so existing sessions keep working; the first launch after updating downloads the new runtime once.

   Failed tool calls now stay marked as failed once a turn finishes, including Python cells that raise an exception, instead of flipping to success.

## 0.10.2

### Patch Changes

- 4ff865e: Share one tab strip between agent conversations and the side panel

   The agent conversation tabs, the right-panel launcher, and the in-panel view
   switcher were separate implementations of the same strip. All three now render
   the shared `TabStrip` on the existing `ui/tabs` primitive, so keyboard roving
   comes from Base UI instead of hand-written handlers. The proximity-hover pill
   is gone, and right-panel tabs keep their labels visible instead of collapsing
   inactive tabs to an icon.

## 0.10.1

### Patch Changes

- 0b78235: Keep the packaged kernel runtime when `fleet-prime` installs Prime Agent

   0.10.0 fixed the runtime install inside the web server, but the `fleet-prime`
   command installs Prime Agent itself before it starts the server, and that path
   still kept only the `prime-agent` executable and deleted the
   `prime-agent-runtime` directory the kernel bootstraps from. The server then
   reused that binary as-is, so sessions started from the npm package could still
   fail with "the runtime bundle that ships beside the Prime Agent binary is
   missing".

   `fleet-prime` and the server now share one installer. It keeps
   `prime-agent-runtime` beside the binary, and an existing binary-only install
   under `~/.prime/fleet/runtimes` is repaired automatically on the next start; no
   manual cleanup is needed.

## 0.10.0

### Minor Changes

- 871ce42: Serve the model catalog from the Prime Agent daemon instead of the SDK

   Fleet no longer builds or refreshes the stock runtime's `ModelRegistry`. The
   model picker reads the pinned daemon's `get_model_catalog`, which re-parses
   `models.json` and `auth.json` from disk on every call, through a short-lived
   in-process snapshot so a page load does not create a daemon session per request.

   Two user-visible fixes come with it:

   - Providers configured only through an environment variable now count as
     configured. The retired path hard-coded `configured: false` for environment
     candidates, so a working `ANTHROPIC_API_KEY` or `GROQ_API_KEY` reported its
     models as unavailable and hid them from the default model list.
   - A custom provider in `models.json` that is missing `apiKey` now produces an
     actionable diagnostic. The runtime silently drops every custom provider in the
     file in that case, with no error on any surface.

   Model thinking levels, the `Unknown model` error, and the stale-model fallback
   to a provider's first available model are unchanged.

### Patch Changes

- daee396: Restore the packaged Python kernel runtime on install

   Fleet's installer extracted the pinned Prime Agent release, installed only the
   executable, and deleted the rest of the payload. The `prime-agent-runtime`
   directory the kernel bootstraps from was destroyed on every install, so sessions
   failed with "the runtime bundle that ships beside the Prime Agent binary is
   missing" even though the release contains it.

   The installer now keeps the packaged runtime beside the binary, repairs an
   existing binary-only install on the next start, and no longer claims a binary is
   missing when the spawn working directory is the thing that does not exist.

- b2648a8: Correct the MCP and provider sign-in guidance

   Fleet cannot start OAuth sign-in itself: the pinned daemon exposes no login command,
   and the only entry point is Prime Agent's interactive terminal. The previous guidance
   told users to "launch Prime Agent in a terminal and complete sign-in", which fails —
   the CLI `mcp` subcommand has no `login`, only `add|list|get|remove`.

   The alerts and the 501 responses now name the commands that exist (`/mcp login <name>`
   for MCP servers, `/login` for providers) and no longer claim a Fleet restart is needed.
   Restarting Fleet cannot reload the credential in any case: the daemon is spawned
   detached and re-attaches to an already-running socket, and it re-reads `auth.json` on
   each call.

- 32f79ab: Contain provider dialogs, protect credential hints, and refresh supported provider model lists when adding models.
- 32f79ab: Refresh cached settings after saving so newly enabled models appear in the model picker without restarting the server.
- 9bf257a: Share one cleared-session presentation value

   The cleared-session presentation was hand-spelled at four reset sites (initial
   state, project switch, session delete, and forbidden-session recovery). A single
   shared, frozen value now backs all of them, so a new required field on the
   presentation type is a compile-time error in one place instead of a silent gap
   in four.

## 0.9.0

### Minor Changes

- 3643a31: Read provider credentials and auth status from `auth.json` instead of the SDK

   Fleet now resolves provider credentials itself rather than through the stock
   runtime's `AuthStorage` and `ModelRegistry`. Model discovery reads the stored key
   from `auth.json` and falls back to the provider's environment variable in the
   same order the runtime used. The provider list derives its "configured" state
   from the credential file, so a key Fleet wrote a moment ago is visible
   immediately instead of only after the runtime reloads its in-memory view.

   This removes the SDK from the credential path. Resource discovery (skills,
   prompts, themes, extensions) still uses the runtime's loader.

- 8b81e09: Run on Prime Agent's native runtime. Fleet now talks to the Prime Agent daemon directly instead of through the legacy TypeScript SDK, and reports a clear error when the installed daemon is not a compatible version. Fleet requires the Rust daemon: a TypeScript daemon that advertises the same protocol and schema revision is refused, because Fleet no longer carries a second adapter path for it.

   Recover chat sessions automatically when an invalid stream event interrupts the browser stream. Replayed text and tool events now resume after a malformed reasoning frame, missing runtime reasoning indexes are normalized before they reach the browser, and steering mid-recovery no longer drops the replayed answer.

   Improve Fleet's navigation for sessions, agents, and connectors, and retire legacy runtime recap and error surfaces. Keep the selected chat model across page reloads.

- 3eea057: Read MCP connections from the Prime Agent daemon, and stop calling the bundled SDK at runtime for provider and model metadata.

   The MCP list now reflects whether a credential actually works, not merely whether one exists. Servers whose stored token had expired were previously shown as connected; those tokens are common, since OAuth refresh expires silently, so the pane could report a working integration that had not been usable for weeks. Fleet also now shows every server the runtime knows about, and marks which ones accept a pasted token.

   Provider and thinking-level metadata come from Fleet's own catalog instead of the SDK's bundled model list, so the settings pane depends on the providers Fleet supports rather than on what that particular SDK build shipped.

- 2d0fb18: Edit Prime Agent settings and provider credentials from Fleet instead of being told to go to the terminal.

   Settings and provider credentials are written to the files Prime Agent reads, using a locked atomic write that never leaves a half-written file and keeps credential files owner-only. Settings that Fleet does not model survive a save, grouped settings such as retry merge field by field, and a file Fleet cannot parse is left untouched rather than replaced. Saving a resource setting reloads the runtime; changing model routing takes effect on the next session.

   Providers that only had a stored credential, with no entry in the engine catalog, were missing from Settings entirely and could not be reviewed or removed. They now appear, while MCP connections stay out of the provider list.

## 0.8.0

### Minor Changes

- ad6e714: Align conversation activity and code blocks with shadcn patterns, and show available runtime reasoning in conversation traces.
- ad6e714: Organize agent activity into compact traces and a session Activity tab, with clearer tool output and subagent messages.
- ef95640: Fleet now provisions the pinned Prime Agent Rust runtime on first launch, verifies the downloaded platform archive and executable checksums, and launches the web UI against that Rust daemon by default.

### Patch Changes

- 848b7ca: Map Prime Agent daemon socket frames onto the `ChatStreamEvent` contract in the web server, and read RLM child session headers read-only instead of opening them through the SDK session manager.
- 2c58710: Web server: add a daemon client for the Prime Agent Rust v0.10.1 daemon (protocol types, socket client, runtime wiring in prime-bridge).
- d2a7bb9: Route Fleet's remaining Prime Agent v0.9.8 SDK config and transcript access through one temporary legacy bridge, read session transcripts without ever rewriting them, and drop Fleet's duplicate IPython kernel prewarm (the runtime provisions its own kernel). `GET /api/health` no longer reports `kernel`.
- ad6e714: Redact credentials in activity traces, preserve assistant child reports, improve tool and artifact activity, and handle runtime startup and downloads safely.
- ad6e714: Handle runtime startup failures and stalled downloads, redact authorization and URL credentials in activity traces, and correct transcript content, artifact placement, downloads, and accessible tool controls.
- 8487dc6: Remove unreachable web UI code: unused exports, dead helpers, and the unused assistant-ui shadcn registry entry. No behavior change.

## 0.7.4

### Patch Changes

- 7d5d50b: Refine the Fleet web frontend and server adapter architecture, harden main-session SSE generation and overflow recovery, clean up presentation sidecars on session deletion, align session-tree message indices across compactions and tool calls, restrict the composer model selector to configured working models added in Settings, fix Settings dialog full-width layout, and decompose large coordinator modules.

## 0.7.3

### Patch Changes

- 69dd5b7: Pin the stock Prime Agent runtime at 0.9.8 (from 0.9.3), together with the matching `prime-agent-core` / `prime-agent-ai` family tarballs. The daemon protocol identity is unchanged (`prime-agent.daemon@7`; schema revision 26 → 30 is additive) and the public `prime-agent` export surface is unchanged, so no daemon adapter changes were required. Fleet adaptations for upstream behavior changes since 0.9.3:

   - Subagent rows and the subagent thread header now show the child's latest `rlm.progress.note` (`progressNote`), and RLM child records carry `activityStaleMs`.
   - Composer ghost-text completion no longer harvests runtime-injected `[autonomous-continuation]`-style user-channel messages (0.9.5 bracket grammar) as human prompts.
   - The `/autonomous` command hint now lists the budget flags (`--max-continuations`, `--max-turns`, `--max-tokens`, `--timeout-ms`, `--gate`) that upstream accepts, and `/scoped-models` names the real Alt+M cycling key.

   Explicit reviewed reason for the under-7-day minimum-release-age window (v0.9.8 published 2026-09-29): user-directed runtime upgrade to pick up 0.9.4–0.9.8 daemon reliability, retry/quota, and Codex model-discovery fixes; the release-family tarballs are checksum-pinned via `PRIME_AGENT_RUNTIME.json`.

## 0.7.2

### Patch Changes

- 6f424fd: Bump the bundled web app's TanStack Start stack together: `@tanstack/react-router` 1.170.32 → 1.170.40 and `@tanstack/react-start` 1.168.49 → 1.168.59 (pulling `@tanstack/start-client-core` 1.170.27 → 1.170.33 and `@tanstack/router-core` 1.171.27 → 1.171.33). Moving the router and Start in lockstep keeps the `server.handlers` route-option augmentation aligned for the API routes. No user-facing behavior change is expected.

## 0.7.1

### Patch Changes

- 38b9e27: Bump the vendored `use-sync-external-store` dependency from 1.6.0 to 1.7.0. No user-facing behavior change is expected; this keeps Fleet aligned with the current React ecosystem patch.

## 0.7.0

### Minor Changes

- aacd3b5: Redesigned control primitives and sidebar. Buttons move to a two-step size ladder (36px default / 28px compact, with legacy `sm`/`md`/`lg` values still accepted) with a press-collapse surface effect and loading spinners; scroll areas gain shape-system scrollbars with a native fallback on touch-primary devices; a new sidebar system adds fluid hover highlights, drag-resize with collapse-on-throw, peek overlays, and keyboard shortcuts (`[` / `]`). Sidebar rename/delete/fork dialogs share one unified dialog state, and resource panels are keyboard-resizable via a WAI-ARIA separator.

## 0.6.6

### Patch Changes

- 71b18a5: Consolidate the web frontend into one application package. The design-system sources, styles, hooks, tests, and checks that used to live in a separate private workspace package now live in `web/app`, and the packaged server bundle resolves its remaining dependencies from their ESM entry points. Nothing changes in the interface: the chat surface, right panels, settings, and tools behave as before, and no action is needed when upgrading.

## 0.6.5

### Patch Changes

- 7cad8f4: Make the composer's inline suggestion adaptive and session-aware. How much of a suggestion is offered now follows how far the matching prompts agree with each other: below 0.5 confidence nothing is shown, between 0.5 and 0.8 only the part every candidate agrees on, and at 0.8 or above the whole continuation — for prompts from the session you are typing in. Cross-session history never extends past the agreed prefix. Since a longer draft narrows the candidate set, a session-tier suggestion lengthens on its own as you type, and shortens when the field is contested instead of committing to a guess.

   Prompts from the session you are typing in win outright over the cross-session history, so a session's own vocabulary is preferred and a new session still behaves exactly as before, from the history.

   The suggestion corpus now covers your whole history. It used to be read from each session's _model context_ — the branch leading to the current leaf, with everything before a compaction boundary replaced by its summary — and to skip sessions over 2 000 messages and anything past the 400 most recently touched. That read saw 522 prompts where the store holds 682: prompts you had written were missing from the very corpus meant to remember them, which is why a follow-up typed mid-conversation so often found nothing. Reading the session's entries instead recovers them. Rebuilds still skip marathon sessions (over 10 000 entries) so a pathological transcript cannot dominate the background build.

   The command chip is gone. A recognised command is now offered in the same inline suggestion as a **replacement** — Tab sets the composer to the command rather than running it, so nothing executes without a second, explicit Enter. Escape dismisses the ghost and, for execute-band matches, suppresses auto-run for that draft until you edit it. Tab still belongs to the slash-command and `@mention` menus first.

## 0.6.4

### Patch Changes

- 2ce0f1b: Compose qredence-ui onto shared ui controls, place the workspace tree beside the preview with safer right-panel sizing, and bump age-safe web design dependencies.
- fbce697: Add optional composer command routing. With a `TYPESAFE_API_KEY` set on the server and the new Settings → Chat toggle turned on, a message that is really describing a built-in command is recognised: read-only commands run on submit, and state-changing ones are offered as a dismissible chip. Anything else — including every failure mode, a disabled toggle, or a missing key — is sent to the agent exactly as before.
- d189496: Add ghost-text autocomplete to the chat composer. As you type, a dimmed completion from your own earlier prompts appears after the caret; Tab accepts it, Escape dismisses it. Tab still belongs to the slash-command and `@mention` menus first, and a completion is only ever offered when the caret is at the end of the draft, so accepting can never insert text somewhere you were not looking.
- 7135cc0: Add shadcn Typeset for chat markdown, migrate `cn` to `cn@0.3.0` (`createCn` with Fleet font-size groups), and reorganize `qredence-ui` into coherent chat/panels folders without changing public behavior.
- afd5b65: Polish Fleet UI layout tokens: 8px grid, 24px shell inset/radius, concentric 8/16/24 radii, and density padding on chat/panel/settings shells.

## 0.6.3

### Patch Changes

- 1fdc437: Add a Session Tree right panel with branch browsing, transcript highlighting, and rewind-from-history support backed by dedicated session-tree protocol handlers.

## 0.6.2

### Patch Changes

- 8091f12: Polish the composer controls: unify Agent and Model selector triggers, use shared button chrome, apply brand-blue focus and send accents, open slash commands from plus without inserting `/`, and dismiss trigger menus on outside click.
- 0fc2a5f: Absorb chat UI into first-party qredence-ui, drop legacy Fleet/Beui identifiers, tighten shared chat tokens, and isolate streaming work from the composer.
- 582b775: Remove unused POST /api/chat/model endpoint (internal cleanup; no user-facing behavior change).
- f158eda: Remove unused pi hooks and server bridge exports (internal cleanup; no user-facing behavior change).
- 1aba5a9: Remove unused workspace browse/root API endpoints and client method (internal cleanup; no user-facing behavior change).
- 1900684: Wire density, reduced-motion, and transcript-follow settings, collapse overlapping turn-progress UI, and align chat tokens with the Fleet theme.

## 0.6.1

### Patch Changes

- 32da53c: Fix clipped right-panel tabs, low-contrast chrome menus, header New chat, and hung workspace Markdown previews.
- ada7fde: Restore the source-checkout `fleet-prime.sh` launcher, replace an existing `fleet-agent` symlink instead of writing through it, and keep the web launcher running if an SSR stream times out.

## 0.6.0

### Minor Changes

- 6889089: Edit queued steering and follow-up messages in place from the Fleet web UI, with the same expected-text guards and queue synchronization as deletion. Empty edits delete; otherwise the message is replaced via the queue PATCH seam.
- 3299983: Keep slash commands with arguments in the composer until submit, title command-only sessions from Fleet sidecars instead of "(no messages)", and add a Settings MCP connections surface with browser-safe list, add, login, and logout.

## 0.5.11

### Patch Changes

- 786027b: React health triage, streaming correctness and trust-boundary hardening, design hygiene, and measured perf fixes across the Fleet Prime web app.
- 786027b: Improve chat-workspace reliability, loading performance, and project safety:

   - Keep verified uploaded raster images renderable in previews while preserving forced downloads for other attachments.
   - Defer Settings and Fork dialogs until they are first opened, so their lazy chunks stay off the cold-load path.
   - Preserve staged attachments when direct or queued sends fail, and reconcile duplicate streamed question frames so answered questions close correctly.
   - Ignore stale session-resume failures before recovery can replace a newer session.
   - Prevent projects from targeting GitHub CLI credential directories, including relocated XDG configuration paths.
   - Keep existing settings with more than 100 resource entries readable while enforcing bounded update requests.
   - Allow JSONL exports to create nested directories within the active project without weakening path confinement.

## 0.5.10

### Patch Changes

- bfb0429: Improve Fleet Prime development startup, orb setup, and UI responsiveness with faster Vite loading and more stable chat controls.

## 0.5.9

### Patch Changes

- 280ba1b: Make the generated bundle-budget release metadata deterministic so immutable npm release retries produce the same artifact checksum.

## 0.5.8

### Patch Changes

- 244d1dc: Replace the tab icon with the new Qredence brand marks: themed SVG favicons (white mark on dark schemes, black mark on light schemes) plus a regenerated multi-size ICO fallback. Tracks the canonical brand sources under assets/brand and refreshes the public logo copies.
- 244d1dc: Show the released Fleet package version as a badge in the session sidebar footer, baked in at build time from the launcher manifest.
- 244d1dc: Fall back to the first available model of a known provider when the requested model id no longer resolves (e.g. a stale persisted default after an upstream catalog change) instead of failing the turn. Unknown providers still error. Also fixes the standalone browser-smoke bundling check to resolve workspace runtime packages.
- 244d1dc: Pin the stock Prime Agent runtime at 0.9.3 (daemon macOS-timezone creation fix, Codex model discovery fix, usage/summary additions). The daemon protocol identity is unchanged and all API deltas are additive, so no adapter changes were required. Also surfaces the upstream kernel stderr tail in the Repl panel as session kernel diagnostics.

   Explicit reviewed reason for the under-7-day minimum-release-age override (v0.9.3 released Sep 6): user-directed upgrade for daemon reliability and catalog freshness. Note: 0.9.3 does not send x-opencode-session, so OpenCode Go models remain gateway-rejected until an upstream release adds session-header support.

- 244d1dc: Revamp the Settings dialog around the fixed xl canvas pattern: fixed-height dialog with a grouped section sidebar (Workspace, Models, Advanced), visible sidebar title, narrower sidebar rail, and a section Select on small screens replacing the tab strip. Removes the now-unused DiscreteTabs primitive.
- 244d1dc: Subagent tabs gain a pinned composer so a child thread can be messaged directly, mirroring how the upstream agents view attaches to any agent row for an interactive turn. `POST /api/chat` accepts an optional `childId` alongside the parent `sessionId` (text-only turns with steer admission); the turn runs on a borrowed per-turn connection that is disposed on settle, with live frames carried by the existing child watcher stream and abort via `POST /api/chat/abort`.
- 244d1dc: Refresh patch/minor dependencies (Biome 2.5.11, Zod 4.5.4, TanStack Query, lucide-react, shadcn, streamdown, OpenUI libs) and add protocol contract tests. Regenerate the OpenUI contract for the updated schema emitter (equivalent `type: ["string", "number"]` shape). Keep happy-dom pinned at 20.11.6: 20.12.0 throws unhandled AbortErrors from Animation.cancel under motion-dom and fails `test:web`.

## 0.5.7

### Patch Changes

- 02b9353: Refactors chat session bootstrap and live event handling, improves scoped agent-tab state and chat activity surfaces, and coalesces repeated child-session refreshes.

## 0.5.6

### Patch Changes

- ddeafb1: Shrinks the welcome-route eager JavaScript bundle (~7%) by lazy-loading chat panels, timelines, and pickers behind skeleton fallbacks, isolates composer keystrokes from transcript re-renders, and adds zero-dependency LCP/INP/CLS telemetry plus a bundle-budget snapshot for CI.

## 0.5.5

### Patch Changes

- 6f6db1c: Adds first-class read-only subagent conversation tabs with resilient live and snapshot transcript handling.
- 2a1e883: adding changeset

## 0.5.1

### Patch Changes

- 66cc436: Align the checked-in package version with the existing npm release baseline
  and establish the automated Changesets release flow.

All notable changes to `@qredence/fleet` are recorded here by Changesets.

## 0.5.0

Existing npm baseline before the repository-managed release workflow.
