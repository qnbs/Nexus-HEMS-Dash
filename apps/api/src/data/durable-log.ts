/** Appends NDJSON lines. A failure never throws, but it is counted and logged. */

import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { incrementMetric } from '../middleware/metrics.js';

export type DurableStore = 'command_audit' | 'decision_audit' | 'dead_letter';

export const MAX_LOG_BYTES = 10 * 1024 * 1024;

const failing = new Set<DurableStore>();
let writeErrors = 0;

/** Failed writes since the process started. */
export function getWriteErrorCount(): number {
  return writeErrors;
}

export function appendDurableLine(store: DurableStore, path: string, value: unknown): boolean {
  try {
    mkdirSync(dirname(path), { recursive: true });
    appendFileSync(path, `${JSON.stringify(value)}\n`, 'utf8');
    failing.delete(store);
    return true;
  } catch (err) {
    writeErrors += 1;
    incrementMetric(
      'hems_storage_write_errors_total',
      'Audit and dead-letter lines that could not be written',
      'counter',
      1,
      { store },
    );
    // Log the start of a failure only; the counter shows how many lines were lost.
    if (!failing.has(store)) console.error(`[Storage] Writing ${store} failed:`, err);
    failing.add(store);
    return false;
  }
}

/** Drops the oldest half of the lines once the file exceeds MAX_LOG_BYTES. */
export function trimDurableLog(path: string): void {
  try {
    const content = readFileSync(path, 'utf8');
    if (Buffer.byteLength(content, 'utf8') < MAX_LOG_BYTES) return;
    const lines = content.split('\n').filter(Boolean);
    writeFileSync(path, `${lines.slice(Math.floor(lines.length / 2)).join('\n')}\n`, 'utf8');
  } catch {
    // A missing file needs no trimming; a failing one is reported by the next append.
  }
}
