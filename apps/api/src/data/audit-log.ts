/**
 * AuditLog — Persists automated energy router decisions.
 *
 * Storage: append-only NDJSON file (`<data directory>/audit.ndjson`).
 * No native binary dependencies — pure Node.js fs module.
 *
 * Retention: at 10 MB the file becomes `audit.ndjson.1`, which replaces the previous one.
 */

import { DECISION_AUDIT_PATH } from '../runtime-paths.js';
import { appendDurableLine, readRecentLines } from './durable-log.js';

export interface AuditEntry {
  ts: number;
  action: string;
  reason: string;
  priceEurKwh: number;
  socPercent: number;
  pvPowerW: number;
  inverterLimitW: number;
}

/** Persist a single audit entry (append-only NDJSON). */
export function writeAuditEntry(entry: AuditEntry): void {
  appendDurableLine('decision_audit', DECISION_AUDIT_PATH, entry);
}

/** Read the most recent N audit entries (default: 100). */
export function readRecentAuditEntries(limit = 100): AuditEntry[] {
  try {
    return readRecentLines<AuditEntry>(DECISION_AUDIT_PATH, limit);
  } catch {
    return [];
  }
}
