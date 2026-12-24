# Offline Sync Design — Nexus-HEMS-Dash

> **Status:** Active design — **slices 1–4** shipped. **2026-11:** server-wins marks queued settings as terminal `discarded` (not retryable `failed`); reconcile fail-closed when diff apply fails (#448). Multi-tab replay uses `navigator.locks` when available (`withOfflineSyncLock`); otherwise replay runs unlocked and duplicate selection is only partially mitigated by per-row CAS on stale `syncing` reclaim (#448). HA API uses optional Redis (`REDIS_URL`, ADR-030).
> **Created:** 2026-04-25
> **Owner:** @qnbs

This document describes the offline-first synchronization architecture, conflict resolution strategy,
and replay safety mechanisms for Nexus-HEMS-Dash.

---

## 1. Current State

`apps/web/src/lib/offline-cache.ts` — Dexie v3 schema, 4 tables:
- `energySnapshots` — last 1000 energy data points (auto-trimmed)
- `sankeySnapshots` — last Sankey layout
- `tariffData` — cached price arrays (provider + TTL)
- `userPreferences` — key/value pairs

`apps/web/src/lib/background-sync.ts` — Action queue with:
- Exponential backoff (2s → 30s cap, 5 retries)
- Service Worker background sync registration
- `HIGH-05` fix: Auth header on every fetch
- Online/offline event listeners

**Shipped capabilities (v1.12.x):**

| Capability | Status |
|------------|--------|
| Idempotency keys on retried commands | ✅ Slice 1 |
| Command TTL + JWT gate before hardware replay | ✅ Slice 2 |
| `syncState` + `/api/sync/version` drift detection | ✅ Slice 2 |
| Conflict UI + deferred settings replay while conflicted | ✅ Slice 3 |
| `GET /api/sync/diff` + server-wins settings reconcile | ✅ Slice 4 |
| Terminal `discarded` offline status on server-wins (#448) | ✅ v1.12.2+ unreleased on `main` |
| Optional Redis-backed sync version (ADR-030) | ✅ API stores |

**Open follow-ups:**

| Gap | Impact | Tracking |
|-----|--------|----------|
| Hardware commands with unknown server outcome | Unsafe blind replay | #448 / ledger hardening |
| Cross-tab generation lease beyond Navigator Lock | Rare duplicate replay | #448 backlog |
| Settings conflict UX uses server-wins for settings queue | User “local wins” still available for replay path | by design |

---

## 2. Conflict Resolution Strategy

**Chosen model: Tiered by data type**

| Data Type | Strategy | Rationale |
|-----------|----------|-----------|
| Hardware commands (EV, battery, heat pump) | Server-wins + idempotency key | Safety-critical; server validates physical constraints |
| User settings/preferences | **Server-wins** on conflict reconcile (Slice 4) | `reconcileServerSettings()` applies `/api/sync/diff` without per-key timestamp comparison; queued settings conflicts mark local rows `discarded` (#448). Optional “keep local” replay remains a separate UX path (see open follow-ups). |
| Tariff cache | Always discard local on reconnect | Server is source of truth for pricing |
| Energy snapshots (read-only) | Append-only; no conflict possible | Historical data, never mutated |

---

## 3. Implementation: `lastSyncVersion`

### 3.1 Schema Extension (offline-cache.ts)

Add `lastSyncVersion` to `CachedUserPreferences` and a new `syncState` table:

```typescript
export interface SyncState {
  id?: number;
  key: 'global';
  serverVersion: number;   // monotonic server counter / server timestamp
  clientSyncedAt: number;  // wall-clock milliseconds
  conflictsDetected: number;
  conflictsResolved: number;
}
```

Dexie schema v4 migration:

```typescript
this.version(4).stores({
  energySnapshots: '++id, timestamp, createdAt',
  sankeySnapshots: '++id, timestamp, createdAt',
  tariffData: '++id, provider, timestamp, expiresAt',
  userPreferences: '++id, &key, updatedAt',
  syncState: '++id, &key',            // ← new
}).upgrade(async (trans) => {
  // Seed initial syncState record
  await trans.table('syncState').add({
    key: 'global',
    serverVersion: 0,
    clientSyncedAt: 0,
    conflictsDetected: 0,
    conflictsResolved: 0,
  });
});
```

### 3.2 Background Sync: Idempotency Keys

Every action dispatched to the queue receives a UUID `idempotencyKey`:

```typescript
export interface OfflineAction {
  id?: number;
  type: string;
  payload: string;           // JSON
  status: 'pending' | 'syncing' | 'completed' | 'failed';
  retryCount: number;
  idempotencyKey: string;    // ← new: crypto.randomUUID() on action creation
  createdAt: number;
  updatedAt: number;
  errorMessage?: string;
}
```

The server checks `X-Idempotency-Key` header and returns `200 OK` with cached result for
duplicate requests within 5 minutes — preventing double execution on retry.

### 3.3 Conflict Detection

On reconnect, the sync service fetches the server's current `syncVersion`:

```typescript
async checkServerVersion(): Promise<number> {
  const resp = await fetch('/api/sync/version', { headers: this.getAuthHeader() ?? {} });
  if (!resp.ok) return -1;
  const { version } = await resp.json() as { version: number };
  return version;
}

async detectConflicts(): Promise<boolean> {
  const state = await db.syncState.where('key').equals('global').first();
  const serverVersion = await this.checkServerVersion();
  if (serverVersion < 0) return false; // cannot determine
  return serverVersion > (state?.serverVersion ?? 0);
}
```

### 3.4 Reconciliation Protocol

```
Client reconnects → fetch serverVersion
├─ serverVersion > localSyncedVersion?
│   ├─ YES → markSyncConflict (on `main`: can bump `syncState.serverVersion` to remote head and miss intervening diff — **#448**; **#467** preserves last-applied baseline for `since=`)
│   │   └─ show SyncConflictDialog (no auto-reconcile)
│   │   ├─ user chooses server-wins (resolveSyncConflict → 'server')
│   │   │   ├─ reconcileServerSettings(since=baseline): GET /api/sync/diff → full snapshot if `fullResyncRequired` (#467) else incremental apply
│   │   │   │   ├─ full path: `GET /api/settings` must return `snapshotComplete: true` (fail closed on empty in-memory restart); server redacts `influxUrl` credentials
│   │   │   │   ├─ apply OK → discard queued settings (`discarded` #448), record server version, clear flag
│   │   │   │   └─ apply FAIL → throw; conflict remains open (no replay, no version bump)
│   │   └─ user chooses local-wins (resolveSyncConflict → 'local')
│   │       ├─ replay pending actions (force) → verify GET /api/sync/version
│   │       │   ├─ both OK → clear conflict flag
│   │       │   └─ replay or version FAIL → conflict remains open
│   └─ NO → No conflict
├─ Background replay of pending actions (idempotency keys; withOfflineSyncLock when available)
└─ Update clientSyncedAt
```

---

## 4. Replay Safety

### 4.1 Command Re-execution Prevention

Hardware commands in the offline queue are tagged as `oneshot = true`:
- Once a command reaches `completed` or after TTL expiry (default: 5 minutes), it is **never** replayed
- The `idempotencyKey` on `X-Idempotency-Key` header provides server-side deduplication
- Commands older than 5 minutes are auto-expired (not retried) with status `expired`

### 4.2 Auth Token Liveness

Before replaying any action, background sync checks if the stored token is still valid
(expiry check from JWT payload). Expired token → prompt user to re-authenticate before sync.

```typescript
private isTokenValid(): boolean {
  const token = localStorage.getItem('nexus-hems-auth-token');
  if (!token) return false;
  try {
    const [, payloadB64] = token.split('.');
    const payload = JSON.parse(atob(payloadB64)) as { exp?: number };
    return !!payload.exp && payload.exp * 1000 > Date.now() + 30_000; // 30s buffer
  } catch {
    return false;
  }
}
```

---

## 5. User-Facing Conflict UI

For **settings** queue conflicts, **“Server-Version übernehmen”** runs server-wins reconcile (`reconcileServerSettings()`): returned server keys overwrite local state without per-key timestamp comparison (see §2). Timestamps in the modal are informational for hardware/other domains only.

When conflicts are detected and cannot be auto-resolved:

1. `OfflineBanner` shows "X Änderungen konnten nicht synchronisiert werden" with a `Details` link
2. Conflict modal shows:
   - Local value (with timestamp)
   - Server value (with timestamp)
   - Two buttons: "Meine Version behalten" / "Server-Version übernehmen"
3. Unresolved conflicts are tracked in `syncState.conflictsDetected`

i18n keys needed:
- `offline.conflictsDetected` → "{{ count }} Sync-Konflikte erkannt"
- `offline.viewConflicts` → "Details anzeigen"
- `offline.keepLocal` → "Meine Version behalten"
- `offline.acceptServer` → "Server-Version übernehmen"

---

## 6. Implementation Roadmap

| Item | Phase | Effort | Status |
|------|-------|--------|--------|
| `SyncState` Dexie table (schema v4) | 2 | 1h | ✅ Shipped (Dexie v12+) |
| `idempotencyKey` on OfflineAction | 2 | 30min | ✅ Shipped (Dexie v12+) |
| `X-Idempotency-Key` header in `executeAction()` | 2 | 30min | ✅ Shipped |
| `isTokenValid()` pre-replay check | 2 | 30min | ✅ Shipped (`isAuthTokenValid`) |
| Server `/api/sync/version` endpoint | 2 | 1h | ✅ Shipped |
| Command TTL expiry (5min oneshot) | 2 | 1h | ✅ Shipped |
| Conflict detection + deferred settings replay | 3 | 3h | ✅ Shipped |
| Conflict UI modal + i18n keys | 3 | 2h | ✅ Shipped |
| Server `/api/sync/diff` + `PUT /api/settings` | 4 | 2h | ✅ Shipped |
| Server-wins reconciliation via diff apply | 4 | 2h | ✅ Shipped |
| Playwright E2E: offline conflict scenario | 4 | 2h | ✅ Shipped |
| Vitest: full reconciliation integration tests | 4 | 1h | ✅ Shipped (unit + E2E) |

**Total estimated effort: ~12h** — can be parallelised across sync-backend (server-side) and
sync-frontend (Dexie + background-sync) tracks.

---

## 7. Further Considerations

1. **CRDTs**: For future multi-user/multi-device use (ADR-009), consider Yjs or Automerge
   for richer CRDT-based conflict resolution instead of Last-Write-Wins.
2. **IndexedDB storage limits**: ✅ Implemented in `apps/web/src/lib/offline-cache.ts` —
   `cacheEnergySnapshot()` trims `energySnapshots` to `500` entries instead of `1000` when
   `navigator.storage.estimate()` reports `<20 MiB` free (`LOW_FREE_STORAGE_BYTES`).
3. **Encryption at rest**: `userPreferences` in offline-cache are unencrypted. For sensitive
   settings (device IPs, credentials), route through the AES-GCM vault in `secure-store.ts`.
4. **PWA background sync API**: Service Worker background sync fires when app is in background.
   Ensure idempotency keys prevent double-execution when foreground sync and SW sync race.
