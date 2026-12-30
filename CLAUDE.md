# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project Overview

Nexus-HEMS Dashboard is a production-grade, real-time Home Energy Management System dashboard. It consolidates 13 protocol adapters (7 core: Victron MQTT, Modbus/SunSpec, KNX, OCPP 2.1, EEBUS/SPINE, evcc, OpenEMS; 6 shipped contrib: Home Assistant, Matter/Thread, Zigbee2MQTT, Shelly, OpenADR 3.1, ExecAdapter; plus an Example contrib template) into a unified React 19 SPA served by an Express 5 backend. Deployable as PWA, Docker container, Tauri desktop app, Helm/Kubernetes release, or Capacitor mobile app. Current package version: `1.13.0`.

**Safety note:** This system controls safety-critical electrical hardware. No regulatory certification (VDE, IEC, CE) has been obtained. See `docs/Safety-Certification-Notice.md` before connecting to live hardware. Always use `ADAPTER_MODE=mock` for development; switch to `live` only after reviewing the pre-deployment checklist in that document.

The current shipped release line is **1.13.0**. Releases are **manual-only** (ADR-015 amended 2026-07-03). See [CHANGELOG.md](CHANGELOG.md), [docs/Release-History.md](docs/Release-History.md), and [docs/Technical-Debt-Registry.md](docs/Technical-Debt-Registry.md).

> ## ⚠️ Hardware Profile & Cloud-First CI Policy (read before running anything)
>
> **The maintainer's local machine is a low-end / RAM-constrained workstation.** Heavy or parallel work locally causes OOM kills, system lag, and stalled shells. Follow this policy in every session.
>
> ### Hard rules (DO)
> 1. **Run local checks one at a time, sequentially.** Make one `Bash` tool call per turn and wait for its result; short read-only commands can be chained inside it. Only one heavy process (linters, vitest, type-check, build, install, Playwright) runs at a time.
> 2. **Cloud-first for heavy gates.** Full `pnpm test:run`, `pnpm test:e2e` (any browser), `pnpm lighthouse`, full `pnpm test:coverage`, `pnpm build` of all packages, container image scans, and CodeQL/Scorecard runs are CI workflows. Trust those workflows; don't recreate them locally unless CI is unavailable or the user explicitly asks.
> 3. **Local loop is `type-check → lint → targeted tests` only.** Targeted means a single test file or a focused workspace (`pnpm --filter @nexus-hems/web exec vitest run path/to/foo.test.ts`), not the whole suite.
> 4. **Use generous timeouts** (180–300 s for vitest, ≥300 s for `pnpm install`, ≥600 s for `pnpm build`). Don't fight slow hardware with shorter timeouts.
> 5. **Use `--concurrent false` (or the equivalent) on every tool that supports it** — `lint-staged --concurrent false`, `turbo run --concurrency=1`, etc.
> 6. **For docs/config-only changes** (`*.md`, JSON/YAML configs not touching code paths), skip local heavy verification entirely and let cloud CI verify.
>
> ### Anti-patterns (DON'T)
> - Several `Bash` calls or `Monitor` tasks in the same turn, or parallel agents that run shell commands.
> - Running `pnpm test:run` (full suite) locally to "make sure" — that's CI's job.
> - Running `pnpm lint`, `pnpm type-check`, `pnpm test`, and `pnpm build` in the same turn.
> - Using `run_in_background: true` for a long-running command and then starting another one before the first finishes.
> - Re-running the same heavy check after a small fix when CI will catch it on the next push.
>
> ### When in doubt
> Push the change, watch CI with `GH_PAGER=cat PAGER=cat gh run list --branch <your-branch> --limit 5`, and iterate from CI logs. Cloud CPU/RAM is cheaper than the maintainer's machine, and CI runs everything on the project's actual baseline (Node 24 LTS, full deps).

## Commands

Scripts are in the root `package.json` (see `docs/Developer-Scripts-Reference.md`). Not obvious from there:

```bash
# Single test file (unit / E2E)
pnpm --filter @nexus-hems/web exec vitest run src/path/to/file.test.ts
pnpm --filter @nexus-hems/api exec vitest run src/path/to/file.test.ts
pnpm --filter @nexus-hems/web exec playwright test tests/e2e/accessibility.spec.ts
```

- `pnpm lint` covers each package's `src/` only; `pnpm lint:all` is the whole-repo gate that blocks in CI (F-02).
- `pnpm check:adapters` is the README adapter-count drift guard (F-04), blocking in CI.
- `pnpm verify:basis` runs type-check, lint and all unit tests (no E2E): leave it to CI.
- Dev ports: API 3000, web 5173 (Vite proxies `/api/*`, `/metrics`, `/ws` to the API).

**Local verification order:** `type-check` → `lint` → targeted unit tests. Do not run heavy checks in parallel on local hardware. Full E2E/Lighthouse/security scans are CI-first; only run locally when CI is unavailable or explicitly requested.

Playwright/E2E rules: `apps/web/tests/e2e/CLAUDE.md`.

Do not remove the `VITE_E2E_TESTING` guard in `apps/web/src/main.tsx`: it stops the service worker from reloading pages mid-test.

## Architecture

Shared dependency versions are single-sourced in the pnpm **catalog** (`pnpm-workspace.yaml` `catalog:`); reference them as `"vitest": "catalog:"`, don't hardcode versions in workspace `package.json`s.

### Dual Zustand Store Pattern (critical)

- **`useAppStore`** (`apps/web/src/store.ts`) — UI/settings with `persist` middleware → localStorage. Holds `EnergyData`, `FloorplanState`, `StoredSettings`, locale, theme.
- **`useEnergyStore`** (`apps/web/src/core/useEnergyStore.ts`) — adapter aggregation into `UnifiedEnergyModel`; no persistence. Synced back via `useAdapterBridge()`.
- Settings/UI state → `useAppStore`. Real-time energy data → `useEnergyStore`.
- Use `useAppStoreShallow` for multiple selectors — never two separate `useAppStore` calls in the same render path.

### Adapters

Frontend adapter rules: `apps/web/src/core/adapters/CLAUDE.md`. Backend protocol adapters are a separate system with a different interface: `apps/api/src/protocols/CLAUDE.md`.

SunSpec register decoding lives only in `apps/web/src/core/sunspec-transforms.ts`, shared by the main-thread adapter and `adapter-worker.ts`: change it there, not in two places.

### Key Infrastructure

- **Circuit Breaker** (`apps/web/src/core/circuit-breaker.ts`): FSM CLOSED → OPEN → HALF_OPEN. Failure threshold 5, cooldown 30 s, half-open success threshold 2. Built into BaseAdapter.
- **Command Safety** (`apps/web/src/core/command-safety.ts`): All hardware commands go through Zod schema validation, rate limiting (30 cmd/min), IndexedDB audit trail.
- **Web Workers**: AI inference (`ai-worker.ts`), Sankey layout (`sankey-worker.ts`), REST polling (`adapter-worker.ts`, SSRF-hardened URL allowlist).
- **MPC Optimizer** (`apps/web/src/lib/optimizer.ts`): EMHASS-inspired LP day-ahead scheduler with PV/load forecasting, battery constraints, tariff-aware cost minimization.
- **AI Client** (`apps/web/src/core/aiClient.ts`): thin web wrapper over **`@nexus-hems/ai-core`** (`packages/ai-core`). API keys encrypted AES-GCM 256-bit in IndexedDB via `apps/web/src/lib/ai-keys.ts` — never in env vars or plain text.
- **AI Core** (`packages/ai-core`): the provider-agnostic AI layer — `UnifiedAIOrchestrator` (`orchestrator.ts`) with a fallback chain, cloud providers (OpenAI/Anthropic/Gemini/…), and the non-destructive `prompt-sanitizer.ts` (`sanitizeRequest` returns `{ request, verdict }`; PII redaction + injection **flagging**, fails closed on oversized `context`). **Local in-browser LLM engines (WebLLM/Transformers.js/ONNX) are deferred (ADR-029):** their `isAvailable()` returns `false` unless `VITE_ENABLE_LOCAL_LLM=true`, and their heavy runtime packages are intentionally NOT in `dependencies` — do not re-add them or wire a resolver without an ADR (would reopen the `unsafe-inline`-free CSP). Default AI path is the local heuristic engine.
- **Shared Types** (`packages/shared-types/src/protocol.ts`): Zod schemas for `EnergyData`, `WSCommand`, `AuthToken`, `UnifiedEnergyModel`, etc. Import as `@nexus-hems/shared-types`.
- **VPP Service** (`apps/web/src/core/vpp-service.ts`): Virtual Power Plant aggregation per UC 2.6.2 / VDE-AR-E 2829-6 — composes flex offers from battery/EV/heat-pump, submits via OpenADR 3.1 API proxy.
- **UC26 Translator** (`apps/web/src/core/uc26-translator.ts`): Matter↔OpenADR 3.1 interworking (UC 2.6.1–2.6.3) — translates DR events to Matter DEM cluster commands.

### App Shell Structure

`AppShell` (`apps/web/src/components/layout/AppShell.tsx`) renders a `<main id="main-content">` that wraps all route content. All page components render their `<h1>` inside this element via `PageHeader`. E2E tests should use `page.locator('#main-content h1')` to target page-specific headings rather than a bare `h1` selector.

The app has no onboarding gate — `AppShell` renders directly without any `inert`/overlay mechanism. New users land directly on `CommandHub`.

The app header is `position: fixed` with a JS-measured `--header-height` CSS variable driving the matching top padding on the content column (fixes a scroll-away regression where a custom `@layer utilities` rule in `index.css` could override Tailwind's `sticky`/`fixed` by source order). Do not switch the header back to `sticky`/`relative`, and be careful adding position utilities in `index.css` `@layer utilities` — they can silently win over Tailwind classes.

### Server

- `apps/api/index.ts` thin wrapper → `startServer()` in `apps/api/src/index.ts`
- All routes are Express Router factories (`createXxxRoutes()`) mounted via `app.use()`
- `requireJWT` protects all endpoints except the health checks under `/api/health`
- JWT utilities: `apps/api/src/jwt-utils.ts`
- `ADAPTER_MODE=mock|live` controls mock vs live adapter data (default: `mock`; live requires `ALLOW_LIVE_HARDWARE=true`)
- `READ_ONLY_MODE=true` (SAF-05) globally blocks **all** hardware control commands at both the API (WebSocket, `apps/api/src/ws/energy.ws.ts`) and frontend (`command-safety.ts`) levels, regardless of scope or adapter config — for certification-grade deployments, incident investigation, and commissioning. Helpers: `isReadOnlyMode()` (`apps/api/src/config/read-only-mode.ts`), `isReadOnlyModeActive()` (`apps/web/src/lib/adapter-mode.ts`). Blocked commands log the `rejected_readonly` audit outcome.
- **OCPP Security Profile 3 mTLS proxy:** the browser never holds CSMS client certificates. The web client POSTs mTLS credentials to `POST /api/ocpp/proxy-session` (`ocpp.routes.ts`) over HTTPS+JWT, receiving a single-use session id (`ocpp-session-store.ts`); it then opens `/ws/ocpp?ticket=<uuid>&session=<uuid>` (`ws/ocpp-proxy.ws.ts`) with a single-use WS ticket (**readwrite** scope minimum). The server consumes the session, enforces the target is a **private/local host** (`isPrivateHost`), opens the mTLS `wss://` upstream (`OcppProxyRelay.ts`, TLS ≥1.2, `rejectUnauthorized`), and relays frames bidirectionally. Frontend helpers: `apps/web/src/lib/ocpp-proxy.ts`.
- **CSP nonce (AUD-02):** production Helmet + nginx drop `style-src 'unsafe-inline'`. `apps/api/src/config/csp-nonce.ts` extracts the Vite build-time nonce from `index.html` and builds `style-src`/`script-src` with `'nonce-…'`; keep the Tauri CSP in sync via `apps/web/scripts/sync-tauri-csp.ts` (guarded by `tauri-csp.test.ts`).
- Production requires `JWT_SECRET`, `API_KEYS`, `WS_ORIGINS` env vars

### React Compiler

Auto-memoization via `babel-plugin-react-compiler`. Never add manual `useCallback`/`useMemo` unless confirmed React Compiler cannot handle the case.

## Toolchain Rules

**Biome 2.5.2 is the primary linter and formatter.** ESLint is retained only for React plugins Biome cannot replace: `react-compiler/react-compiler`, `react-hooks/rules-of-hooks`, `react-hooks/exhaustive-deps`, `react-refresh/only-export-components`.

**Do NOT re-add:** `prettier`, `prettier-plugin-tailwindcss`, `eslint-plugin-prettier`, `eslint-config-prettier`, `@eslint/js`, `typescript-eslint`, `@typescript-eslint/*`, `globals`, `eslint-plugin-react`.

Biome settings: line width 100, 2-space indent, LF, single quotes, trailing commas, semicolons always. `noExplicitAny`: error — use `unknown`, precise interfaces, or discriminated unions instead.

Coverage thresholds are set per package in each `vitest.config.ts`.
- The hard floor is `scripts/check-coverage-baseline.mjs <workspaceDir…>` (`pnpm check:coverage-baseline` guards **web + ai-core**, each with a committed `coverage-baseline.json`); Codecov never blocks. `docs/Testing-Coverage-Strategy.md` holds the higher staged roadmap targets — do not assume those are already enforced in config. Never lower a threshold to make a change pass.

Biome 2.5.2 note: use `biome format apps/ packages/` for the read-only `format:check` script. Do not use `biome format --write=false`; this version rejects that flag/value combination.

Use `pnpm.overrides` (never top-level `"overrides"`) for dependency overrides. Keep `pnpm.onlyBuiltDependencies` in sync with approved native/postinstall packages (`@google/genai`, `esbuild`, `better-sqlite3`, serialport bindings, `core-js`, `protobufjs`, and all `@rolldown/binding-*` platform packages).

## Critical Constraints

- **Never break** `SankeyDiagram.tsx` (D3 Sankey energy flow) or `Floorplan.tsx` (KNX floorplan).
- **Never introduce** Redux, MobX, or alternative state libraries.
- **Never use** Tailwind v3 syntax (`@apply` in arbitrary selectors, `tailwind.config.js` as sole config) — use Tailwind v4 `@theme` / `@import 'tailwindcss'` syntax.
- **Never store** API keys in env vars or unencrypted.
- **Never skip i18n** — every user-visible string uses `t()`. Author English copy in `en.ts` first, then `de.ts` (German is the runtime fallback locale). No inline German/English `t('key', 'fallback')` strings in components — keys only.
- **Never remove** accessibility features. WCAG 2.2 AA mandatory. `type="button"` on all non-submit buttons; `aria-hidden` on decorative icons.
- All lazy-loaded pages use `React.lazy` + `Suspense`.

## Design System

5 themes in `apps/web/src/design-tokens.ts`: `energy-dark`, `solar-light`, `ocean-dark` (default), `nature-green`, `minimal-white`. CSS custom properties via Tailwind v4 `@theme` in `apps/web/src/index.css`. Brand utilities: `glass-panel`, `neon-glow-green/blue/orange`, `energy-pulse`, `focus-ring`. See `DESIGN-SYSTEM.md` for full catalog.

Prefer the branded selector primitives over raw native controls: `ChoiceCardGroup`, `SelectField`, `Disclosure`, and `SgReadyModeSelector` (`apps/web/src/components/ui/`) replaced the gray native `<select>`/radio pickers across settings and wizards (#200/#201). Reach for these when adding new option/toggle UIs so the theme and a11y wiring stay consistent.

Performance budgets are enforced by `pnpm size` and Lighthouse CI. Do not exceed or raise them to make a change pass.

## Commit Convention

Conventional Commits enforced by commitlint. Types: `feat, fix, docs, style, refactor, perf, test, build, ci, chore, revert, security, a11y, i18n`. Scopes include: `sankey, floorplan, adapter, victron, knx, eebus, ocpp, modbus, tariff, ai, pwa, store, ui, settings, auth, db, e2e, deps, docker, ci, theme`.

**Create an ADR** (`docs/adr/ADR-NNN-title.md`) when a change affects: state management approach, new external dependency >50 KB gzipped, protocol adapter architecture, security model, or build toolchain.

**Releases are manual-only** (ADR-015 amended 2026-07-03). `release.yml` runs semantic-release on **manual workflow dispatch only** — never on `push → main` (auto-release caused version churn: three releases in one evening). All version fields (root/workspace/Tauri `package.json`, `helm/nexus-hems/Chart.yaml`) must stay in sync; `.releaserc.json` commits them together. Desktop binaries are owned solely by `tauri-build.yml`. Do not re-enable push-triggered releases. Canonical timeline + incident log: `docs/Release-History.md`.

## Workflow for Every Change

1. If the change touches shared state or adapter data, check both Zustand stores and the adapter interface.
2. Add/update i18n keys in both `apps/web/src/locales/en.ts` and `apps/web/src/locales/de.ts`.
3. Verify with staged, non-parallel checks: `time pnpm type-check` → `pnpm lint` → targeted tests. For docs/config-only changes, prefer targeted Markdown/diff checks plus CI instead of exhausting local hardware.
4. **Before merge:** reach **review quiescence** on the PR — every actionable bot/human comment (including nitpicks and CodeRabbit outside-diff items) fixed or declined; loop until no new actionable comments on the latest SHA. CodeRabbit is asked once more when the PR is finished; waiting long for it is fine, and only a permanent block lets the merge go ahead without it. Canonical process: `docs/runbooks/pr-review-correction-loop.md`.
5. **Merge by hand, never with GitHub auto-merge:** `./scripts/check-merge-ready.sh <pr> <sha>` must report `READY`; then squash with `--match-head-commit`. Procedure: `.agents/skills/hems-pr-governance/SKILL.md`.

When CI is the source of truth, push focused commits and monitor GitHub Actions with non-interactive `gh` commands (`GH_PAGER=cat PAGER=cat gh run view ...`). Avoid terminal UI commands such as `gh run watch` in this workspace because they can leave control sequences in the shell.

**GitHub operations:** Prefer the authenticated `gh` CLI over GitHub MCP tools (e.g. `create_pull_request`) when creating PRs, issues, or comments. The MCP integration can fail with authentication errors in this environment, while `gh` uses the local keyring token.

## Key Docs

- [`docs/README.md`](docs/README.md) — **documentation hub**: index of all docs by task + the canonical status legend; start here
- [`docs/Environment-Variables.md`](docs/Environment-Variables.md) — every env var (scope · default · required); pairs with `.env.example`
- [`docs/Developer-Scripts-Reference.md`](docs/Developer-Scripts-Reference.md) — what each npm/pnpm script does
- `AGENTS.md` — project orientation for all coding agents, plus Cursor Cloud rules (§14)
- `FEATURE_STATUS.md` — shipped vs partial vs planned feature matrix
- `docs/Technical-Debt-Registry.md` — canonical debt/backlog tracker
- `docs/Release-History.md` — canonical tag timeline + manual-release procedure (ADR-015)
- `docs/Manual-Workflow-Triggers.md` — how to dispatch release/Tauri/heavy CI workflows by hand
- `docs/Safety-Certification-Notice.md` — **read before live hardware** — safety hazards, certification status, mock-vs-live delta, Tauri updater guide
- `docs/Adapter-Dev-Guide.md` — how to write new frontend adapters
- `docs/Protocol-Adapter-Guide-Backend.md` — backend `IProtocolAdapter` implementation guide
- `docs/Toolchain-Architecture.md` — living toolchain reference
- `docs/Security-Architecture.md` — threat model, STRIDE, GDPR
- `docs/Deployment-Guide.md` — Docker/Helm/Tauri deployment
- `DEVOPS.md` — CI/CD + code-quality-platform layering (see below)

## Code-Quality Platforms

Quality feedback is layered (full matrix + ownership in `DEVOPS.md`, ADR-027):

- **Blocking (Layer 1):** `ci.yml` (lint, type-check, unit tests + `check-coverage-baseline.mjs`, build, size, E2E, fuzz), `codeql.yml` (CodeQL), and `security-full.yml` (Semgrep, Gitleaks, anti-trojan-source, dep audit). These alone gate merges.
- **Advisory signals (Layer 2):** **DeepSource** (`.deepsource.toml`) + **Codecov** (`.codecov.yml`, `informational`, flags web/api). The hard coverage floor stays `check-coverage-baseline.mjs` — Codecov never blocks.
- **Advisory AI review (Layer 3):** **CodeRabbit** (`.coderabbit.yaml`) + **CodeAnt.ai** (`.codeant/`). Analyzers are de-duplicated so each signal has one owner.

When acting on any platform's findings, ask the maintainer before a fix that (1) lets a command reach real hardware or changes what is sent to it, (2) removes or loosens a safety check: login and scopes, rate limits, read-only mode, confirmation dialogs, value limits or the audit trail, or (3) raises a threshold or budget. Such changes can cause physical harm or hide a fault. Other fixes in these areas go through the normal PR with a test. Dependency updates: **Dependabot** owns npm/pnpm, Docker, Compose, Cargo and GitHub Actions under ADR-032. Never re-add a duplicate CodeQL/Semgrep/Scorecard definition — they are single-sourced (`codeql.yml` / `security-full.yml` / `scorecard.yml`).

## graphify

`graphify-out/` is git-ignored and may be absent. If it exists, read `graphify-out/GRAPH_REPORT.md` before answering architecture questions, and run `graphify update .` after changing code.
