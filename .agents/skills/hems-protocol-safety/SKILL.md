---
name: hems-protocol-safety
description: Safety-critical HEMS hardware and protocol engineering guardrails for Nexus-HEMS adapters (OCPP, EEBUS, Modbus, Victron, KNX, MQTT, OpenADR, Zigbee2MQTT, Matter). Use when modifying protocol adapters, command routing, target selection, READ_ONLY_MODE, command-safety, or mock-only tests.
---

# Nexus-HEMS Protocol & Actuation Safety

Canonical authority remains in `docs/Safety-Certification-Notice.md`, `CLAUDE.md`, and `AGENTS.md`. This skill defines the verification checklist for any hardware-facing or command-routing change.

## 1. Non-Negotiable Safety Invariants

- **Mock-only testing:** Keep `ADAPTER_MODE=mock` and never actuate physical electrical hardware. Preserve the double opt-in live guard (`ADAPTER_MODE=live` + `ALLOW_LIVE_HARDWARE=true` and `VITE_*` mirrors).
- **Read-only enforcement:** Never weaken `READ_ONLY_MODE=true` checks in API middleware, WebSocket gateways, proxy relays, or `apps/web/src/core/command-safety.ts`.
- **Fail-closed targeting:** Hardware commands must resolve to an explicit, unambiguous target adapter/station (`apps/api/src/protocols/ProtocolCommandRouter.ts`, `apps/web/src/core/useEnergyStore.ts`). Reject unknown, stale, colliding, or ambiguous targets rather than silently falling through or broadcasting.
- **Canonical identity (`#458`):** Do not overwrite existing live adapter/session registrations on ID collision; reject duplicates and bind outbound pending calls and debounce/dedupe keys to canonical socket/adapter identity.
- **Durable rejection auditing:** Record safety and routing rejections in the audit trail (backend NDJSON `CommandAuditEntry` / frontend IndexedDB `logCommandAudit` + Prometheus metrics) without spending rate-limit tokens on invalid/rejected targets.

## 2. Frontend Adapter & Bundle Guardrails

- **Lazy chunk budget (`#405`):** Never statically import lazy-loaded adapters (`ocpp-21`, `evcc`, `openems`) into `apps/web/src/core/adapters/adapter-registry.ts`. Pass metadata (`initialCapabilities`, `initialSupportedCommands`) inline to `createLazyEnergyAdapter` (see `docs/runbooks/adapters-bundle-budget-405.md`).
- **Capability & command parity:** When adding or modifying a writable `EnergyAdapter`, implement `supportsCommand(type)` accurately and keep `COMMAND_REQUIRED_CAPABILITY` aligned.
- **Localized failure copy:** Author new `safety.*` or `hardwareRegistry.*` keys in `apps/web/src/locales/en.ts` first, mirror in `apps/web/src/locales/de.ts`, and verify with `scripts/check-i18n.sh`.

## 3. Required Proof Pattern

1. Run a **blast-radius check** across callers, store selectors, and test mocks (especially `../lib/db` mocks when touching `useEnergyStore.ts`).
2. Add targeted **red-before / green-after** Vitest regression tests proving the bug fails before the fix and passes after.
3. Verify affected API/web unit tests and `pnpm exec turbo run type-check --concurrency=1` (or workspace-scoped `pnpm --filter <pkg> exec tsc --noEmit --incremental false`) cleanly before pushing.
