/**
 * AuditLog — Persists automated energy router decisions.
 *
 * Storage: append-only NDJSON file (`<data directory>/audit.ndjson`).
 * No native binary dependencies — pure Node.js fs module.
 *
 * Retention: file capped at MAX_BYTES (10 MB). When exceeded,
 * the oldest half of lines is discarded on the next write.
 */

import { existsSync, readFileSync } from 'node:fs';
import { DECISION_AUDIT_PATH } from '../runtime-paths.js';
import { appendDurableLine, trimDurableLog } from './durable-log.js';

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
  if (appendDurableLine('decision_audit', DECISION_AUDIT_PATH, entry))
    trimDurableLog(DECISION_AUDIT_PATH);
}

/** Read the most recent N audit entries (default: 100). */
export function readRecentAuditEntries(limit = 100): AuditEntry[] {
  if (!existsSync(DECISION_AUDIT_PATH)) return [];
  try {
    const content = readFileSync(DECISION_AUDIT_PATH, 'utf8');
    const lines = content.split('\n').filter(Boolean);
    return lines
      .slice(-limit)
      .reverse()
      .map((line) => JSON.parse(line) as AuditEntry);
  } catch {
    return [];
  }
}
