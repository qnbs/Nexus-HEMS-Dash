/**
 * CommandAuditLog — Persists every hardware command the API receives over WebSocket
 * or REST, accepted or rejected, for forensics and compliance.
 *
 * Distinct from `audit-log.ts` (which records automated EnergyRouter decisions):
 * this captures *operator/client* commands and their outcome. Dispatched commands are
 * recorded by `services/audited-command-dispatch.ts`, the only caller of the router.
 *
 * Storage: append-only NDJSON file (`<data directory>/command-audit.ndjson`).
 * No native binary dependencies — pure Node.js fs module.
 *
 * Retention: file capped at MAX_BYTES (10 MB). When exceeded, the oldest half
 * of lines is discarded on the next write.
 */

import { existsSync, readFileSync } from 'node:fs';
import type { JWTScope } from '../middleware/auth.js';
import { COMMAND_AUDIT_PATH } from '../runtime-paths.js';
import { appendDurableLine, trimDurableLog } from './durable-log.js';

export type CommandOutcome =
  /** Written before a live command is sent. The entry with the result follows. */
  | 'attempted'
  | 'accepted'
  /** Dispatched, but whether the hardware acted on it is not known. */
  | 'unknown'
  /** Repeat of a command already handled or in progress; nothing was dispatched. */
  | 'duplicate'
  | 'rejected_validation'
  /** Refused by the adapter, or not sent because the command ledger failed; see `reason`. */
  | 'rejected_dispatch'
  | 'rejected_scope'
  | 'rejected_ratelimit'
  | 'rejected_readonly';

export interface CommandAuditEntry {
  ts: number;
  /** Unique per entry. Like all optional fields, absent in lines written by older versions. */
  eventId?: string | undefined;
  commandId?: string | undefined;
  idempotencyKey?: string | undefined;
  clientId: string;
  scope: JWTScope;
  commandType: string;
  value: number | string | boolean | null;
  outcome: CommandOutcome;
  reason?: string | undefined;
  /** Adapter that handled the command, else the one the caller asked for (CID-002). */
  targetAdapterId?: string | undefined;
  chargePointId?: string | undefined;
  /** Effective ADAPTER_MODE at execution time ('mock' | 'live'). */
  mode: string;
}

/**
 * Persist a single command audit entry (append-only NDJSON).
 * Never throws. Returns whether the entry was written.
 */
export function writeCommandAuditEntry(entry: CommandAuditEntry): boolean {
  if (!appendDurableLine('command_audit', COMMAND_AUDIT_PATH, entry)) return false;
  trimDurableLog(COMMAND_AUDIT_PATH);
  return true;
}

/** Read the most recent N command audit entries (newest first; default 100). */
export function readRecentCommandAudit(limit = 100): CommandAuditEntry[] {
  if (!existsSync(COMMAND_AUDIT_PATH)) return [];
  try {
    const content = readFileSync(COMMAND_AUDIT_PATH, 'utf8');
    const lines = content.split('\n').filter(Boolean);
    return lines
      .slice(-limit)
      .reverse()
      .map((line) => JSON.parse(line) as CommandAuditEntry);
  } catch {
    return [];
  }
}
