# ADR-034: One data directory for audit trails and dead letters

- **Status:** Proposed
- **Date:** 2026-12-22
- **Deciders:** @qnbs
- **Related:** #402, [ADR-031](ADR-031-kubernetes-wal-deployment-contract.md)

## Context

Only the write-ahead log used `NEXUS_HEMS_DATA_DIR`. The command audit, the decision audit and the
mapping files used a directory next to the code, and dead letters used the working directory. In
the production containers both locations are on a read-only root, so every write failed. The errors
were discarded, and nobody could see that the audit was missing.

The Compose volume had a second problem: its mount point did not exist in the image. Docker creates
such a volume for `root`, while the server runs as uid 65532.

## Decision

- `NEXUS_HEMS_DATA_DIR` holds all persistent files. Dead letters go to its `runtime` subdirectory
  unless `NEXUS_API_RUNTIME_DIR` is set. Without either variable the previous defaults apply.
- One writer appends audit and dead-letter lines. A failed write does not throw. It is logged when
  the failure starts and counted per store in `hems_storage_write_errors_total`.
- A file that reaches 10 MB is renamed to `<name>.1` and replaces the previous one. The rename is
  atomic, so a crash loses nothing, and recording a command never reads the file. The admin API
  reads both files. Each store therefore keeps at least the newest 10 MB once it has rotated;
  copy `<name>.1` away if older entries are needed.
- The server checks at startup whether both directories and existing audit files are writable. `GET /api/health` reports
  `storage.writable` and `storage.writeErrors` without paths, and `hems_storage_writable` exposes
  the result per directory. The HTTP status does not depend on it.
- In live mode an `attempted` entry is written before a command is sent. If that fails, the command
  is rejected (maintainer decision of 2026-12-22). `STOP_CHARGING` is always sent, because blocking
  it would be the larger risk; the missing entry is logged and counted.
- Files at the old location are not moved. The server names old audit files in a warning and still
  reads old mapping files until a file exists in the data directory.
- The image contains the Compose mount point, owned by uid 65532.

## Consequences

- Audit entries survive a container replacement when the data directory is on a persistent volume.
  With the default Helm values it is an `emptyDir`, so entries last as long as the pod (ADR-031).
- Existing Compose volumes that belong to `root` stay unwritable until their owner is changed once.
- In mock mode commands still run when the audit cannot be written.
- `scripts/verify-container-audit.sh` proves the behaviour with the production image in CI.
