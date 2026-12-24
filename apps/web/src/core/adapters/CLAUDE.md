# Frontend adapters

All adapters implement `EnergyAdapter` interface (`apps/web/src/core/adapters/EnergyAdapter.ts`). Adapters extending `BaseAdapter` get circuit breaker, Zod validation, and reconnect logic for free.

**7 core adapters** (`apps/web/src/core/adapters/`):
- `VictronMQTTAdapter` — Victron Cerbo GX / Venus OS via MQTT-over-WebSocket
- `ModbusSunSpecAdapter` — SunSpec Models 103/124/201 via REST bridge. Register→scalar decoding lives in the shared `apps/web/src/core/sunspec-transforms.ts` (MED-12), used by **both** the main-thread adapter and the off-thread `adapter-worker.ts` so parity is a single code path (enforced by `sunspec-transform-parity.test.ts`). Change the transform there, not in two places.
- `KNXAdapter` — KNX/IP via knxd WebSocket bridge
- `OCPP21Adapter` — EV charging, V2X, ISO 15118, §14a EnWG
- `EEBUSAdapter` — EEBUS SPINE/SHIP, mDNS, TLS 1.3 mTLS
- `EvccAdapter` — evcc backend (95%+ hardware support) via REST + WebSocket
- `OpenEMSAdapter` — OpenEMS Edge via JSON-RPC 2.0 over WebSocket

**6 shipped contrib adapters** (`apps/web/src/core/adapters/contrib/`; plus `example-contrib.ts` template):
- `HomeAssistantMQTTAdapter`, `MatterThreadAdapter`, `Zigbee2MQTTAdapter`, `ShellyRESTAdapter`
- `OpenADR31Adapter` — OpenADR 3.1.0 VEN client for demand-response events
- `ExecAdapter` (`exec-adapter.ts`) — whitelisted custom script execution via the backend ExecService
- `ExampleContribAdapter` — template for custom adapter development

`AdapterRegistry` (`apps/web/src/core/adapters/adapter-registry.ts`) handles three registration paths:
```typescript
registerAdapter('my-adapter', (config) => new MyAdapter(config));  // static
await loadContribAdapter('homeassistant-mqtt');                      // dynamic
const ids = await loadAllContribAdapters();                         // load all contrib
```

Plugin lifecycle (OSGi-inspired): install → resolve → start → stop → uninstall. Hot-loading from Settings UI supported. Activation timeout: 10 s. External adapters should export `{ id, factory }` or register through the local adapter registry; do not document a non-existent `@nexus-hems/adapter-registry` package.

**Adapter-count drift guard (F-04):** the README's "13 adapters (7 core + 6 contrib)" is generated between `<!-- ADAPTERS-EN/DE:START -->` markers from `registerBuiltinAdapters()` call sites + `contrib/*.ts` (minus `example-contrib`). After adding/removing an adapter, run `pnpm sync:adapters` and commit — CI's `pnpm check:adapters` fails on stale markers. Don't hand-edit the count.
