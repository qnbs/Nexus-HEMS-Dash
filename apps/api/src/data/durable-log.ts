/**
 * Appends NDJSON lines. A failure never throws, but it is counted and logged.
 *
 * A file that reaches MAX_LOG_BYTES becomes `<name>.1`, replacing the previous one. The rename is
 * atomic, so a crash loses nothing, and only the file size is checked before each line.
 */

import { appendFileSync, existsSync, mkdirSync, readFileSync, renameSync, statSync } from 'node:fs';
import { dirname } from 'node:path';
import { incrementMetric } from '../middleware/metrics.js';

export type DurableStore = 'command_audit' | 'decision_audit' | 'dead_letter';

export const MAX_LOG_BYTES = 10 * 1024 * 1024;

const failing = new Set<DurableStore>();
/** Files whose last line was completed by this process. */
const complete = new Set<string>();
const rotationFailing = new Set<string>();
let writeErrors = 0;

/** Failed writes since the process started. */
export function getWriteErrorCount(): number {
  return writeErrors;
}

const previousFile = (path: string): string => `${path}.1`;

/** Returns the size of the file that the next line goes to. */
function rotateWhenFull(path: string): number {
  const size = statSync(path, { throwIfNoEntry: false })?.size ?? 0;
  if (size < MAX_LOG_BYTES) return size;
  try {
    renameSync(path, previousFile(path));
    rotationFailing.delete(path);
    return 0;
  } catch (err) {
    // A file that is too large is better than a lost line.
    if (!rotationFailing.has(path)) console.error('[Storage] Rotating failed:', path, err);
    rotationFailing.add(path);
    return size;
  }
}

export function appendDurableLine(store: DurableStore, path: string, value: unknown): boolean {
  try {
    mkdirSync(dirname(path), { recursive: true });
    const size = rotateWhenFull(path);
    // A crash or a full disk can leave half a line, which must not swallow the next one.
    const separator = size > 0 && !complete.has(path) ? '\n' : '';
    complete.delete(path);
    appendFileSync(path, `${separator}${JSON.stringify(value)}\n`, 'utf8');
    complete.add(path);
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
    if (!failing.has(store)) console.error('[Storage] Writing failed:', store, err);
    failing.add(store);
    return false;
  }
}

/** The newest entries first. Lines that a crash left incomplete are skipped. */
export function readRecentLines<T>(path: string, limit: number): T[] {
  const entries: T[] = [];
  for (const file of [path, previousFile(path)]) {
    if (entries.length >= limit || !existsSync(file)) continue;
    const lines = readFileSync(file, 'utf8').split('\n');
    for (let i = lines.length - 1; i >= 0 && entries.length < limit; i -= 1) {
      try {
        if (lines[i]) entries.push(JSON.parse(lines[i] as string) as T);
      } catch {
        // Incomplete line.
      }
    }
  }
  return entries;
}
