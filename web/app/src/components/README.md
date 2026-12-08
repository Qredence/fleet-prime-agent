# Feature and component map

The Fleet Prime web application owns its UI source. Product code lives under `web/app/src/features/<domain>/`, shared primitives under `web/app/src/components/`, and every import goes through the `@/*` path alias.

## Architectural layers

```text
features/<domain>/
  components/ → product UI for that domain
  hooks/      → domain hooks and state
  lib/        → domain clients, helpers, and pure logic
components/
  ui/         → shared Base UI primitives, AI Elements compositions, and adapters
  openui/     → generative UI catalog and renderers composed from ui/
  layout/     → app shell, sidebar, header, right-panel shell/registry
  fluid-root.tsx
lib/          → shared infrastructure only (fluid, keyboard, notify, query client, safe storage)
hooks/        → cross-cutting hooks (use-is-mobile, use-hover-capable, use-keyboard-nav-gate, use-fluid-hover)
routes/       → thin TanStack Start routes and route-only entry wiring
```

Feature domains are `chat`, `sessions`, `workspace`, `settings`, `tools`, `artifacts`, `dashboards`, `connectors`, and `agents`. A domain owns its components, hooks, and domain logic together so private code does not need a separate top-level `hooks/` or `lib/` tree.

## Area and contract rules

1. Each feature imports shared UI from `@/components/ui/<file>` and owns its private helpers, hooks, and tests.
2. Cross-feature imports go through an intentional entry component, hook, or `lib/` module rather than another feature's private sub-files.
3. `components/layout/` coordinates cross-feature shell chrome (`ChatWorkspaceShell`, `RightPanelShell`, `ChatHeader`); it does not own feature state stores.
4. Wire contracts stay in `@prime-agent/web-protocol`; browser code never imports the Prime Agent runtime.
5. `web/app/scripts/component-contract-check.ts` and `scripts/check-web-boundaries.mjs` enforce Base UI / `ui/` import boundaries, native control restrictions, static inline-style hygiene, and stock Tailwind typography. The component contract scans both `src/components/` product code and `src/features/`. Knip checks for unused files.
6. Behavior tests live in a `tests/` directory under the component, hook, or module that owns them. Keep composer tests in `features/chat/components/composer/tests/` and layout tests in `components/layout/tests/`.

## Intentional deviations

- `features/chat/components/agent-chat.tsx` stays at the chat components root (central surface with high import fan-out).
- `model-selector*`, `fork-picker-dialog.tsx`, and `chat-welcome*` stay at the chat components root.
- `features/tools/components/` stays flat without an extra `tools/core/` nesting layer.
