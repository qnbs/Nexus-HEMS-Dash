# Backend protocol adapters

Distinct from the frontend adapter system. Lives in `apps/api/src/protocols/` and runs on edge hardware (Raspberry Pi / NUC) with direct network access.

Data flow: `Hardware → IProtocolAdapter → EventBus (500ms buffer) → InfluxDB + LiveEnergyAggregator → WebSocket Gateway → React UI`

- Implement `IProtocolAdapter` from `@nexus-hems/shared-types` (not `EnergyAdapter` — that's the frontend interface)
- Validate every datapoint with `energyDatapointSchema.safeParse()` before emitting; route failures to Dead-Letter Queue
- Register adapters in `apps/api/src/protocols/index.ts`
- Modbus-based adapters must also update `device-map.json`
- **EventBus → WebSocket bridge (HIGH-17, ADR-018):** `LiveEnergyAggregator` (`apps/api/src/services/LiveEnergyAggregator.ts`) subscribes to the EventBus and folds metric-centric, role-tagged `UnifiedEnergyDatapoint`s into the role-centric `EnergyData` snapshot the browser consumes. `energy.ws.ts` (`resolveBroadcastData()`) broadcasts that snapshot only when the effective adapter mode is `live` **and** fresh live data exists (30 s window); otherwise it falls back to the mock stream. Untagged/unmapped datapoints still flow to InfluxDB + the optimizer but do not reach the UI.
- **Per-adapter metrics (MED-18):** `apps/api/src/middleware/adapter-metrics.ts` exposes per-adapter Prometheus counters/gauges via `/metrics` (`metrics.routes.ts`).
- See `docs/Protocol-Adapter-Guide-Backend.md` for reconnect patterns, DLQ, and full testing checklist
