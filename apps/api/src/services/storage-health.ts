import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { logger } from '../core/logger.js';
import { getWriteErrorCount, trimDurableLog } from '../data/durable-log.js';
import { setMetric } from '../middleware/metrics.js';
import {
  API_RUNTIME_DIR,
  DATA_DIR,
  DEAD_LETTER_QUEUE_PATH,
  PACKAGE_DATA_DIR,
} from '../runtime-paths.js';

const PROBE_INTERVAL_MS = 30_000;
const FAILED_PROBE_INTERVAL_MS = 5_000;

let lastProbe: { at: number; writable: boolean; writeErrors: number } | undefined;

function canWrite(directory: string): boolean {
  const probe = join(directory, `.write-probe-${randomUUID()}`);
  try {
    mkdirSync(directory, { recursive: true });
    writeFileSync(probe, 'ok');
    rmSync(probe);
    return true;
  } catch {
    return false;
  }
}

function probeStorage(): boolean {
  const results = { data: canWrite(DATA_DIR), runtime: canWrite(API_RUNTIME_DIR) };
  for (const [directory, writable] of Object.entries(results)) {
    setMetric(
      'hems_storage_writable',
      'Whether the directory accepts writes (1) or not (0)',
      'gauge',
      writable ? 1 : 0,
      { directory },
    );
  }
  const writable = results.data && results.runtime;
  lastProbe = { at: Date.now(), writable, writeErrors: getWriteErrorCount() };
  return writable;
}

/** The last result is reused, so public health requests cannot cause a write each. */
function getRecentProbe(writeErrors: number): boolean | undefined {
  if (!lastProbe) return undefined;
  const age = Date.now() - lastProbe.at;
  if (!lastProbe.writable) return age < FAILED_PROBE_INTERVAL_MS ? false : undefined;
  // A failed write since then means that the result is out of date.
  return age < PROBE_INTERVAL_MS && writeErrors === lastProbe.writeErrors ? true : undefined;
}

/** Safe for the public health endpoint: contains no paths. */
export function getStorageHealth(): { writable: boolean; writeErrors: number } {
  const writeErrors = getWriteErrorCount();
  return { writable: getRecentProbe(writeErrors) ?? probeStorage(), writeErrors };
}

/** Audit files from before `NEXUS_HEMS_DATA_DIR` applied to them. They are kept but no longer read. */
export function findOrphanedFiles(oldDir: string = PACKAGE_DATA_DIR): string[] {
  if (oldDir === DATA_DIR) return [];
  return ['command-audit.ndjson', 'audit.ndjson']
    .map((name) => join(oldDir, name))
    .filter((path) => existsSync(path));
}

/** Startup check. Only reports; whether commands are blocked without an audit is not decided here. */
export function initializeStorage(): boolean {
  const writable = probeStorage();
  if (!writable) {
    logger.error('Storage is not writable: command audit and dead letters are being lost', {
      dataDir: DATA_DIR,
      runtimeDir: API_RUNTIME_DIR,
    });
  }
  for (const path of findOrphanedFiles()) {
    logger.warn('Audit file at the old location is no longer read; archive or append it', {
      path,
      dataDir: DATA_DIR,
    });
  }
  trimDurableLog(DEAD_LETTER_QUEUE_PATH);
  return writable;
}
