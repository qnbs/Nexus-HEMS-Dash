import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

/** `apps/api/data` in the repository; next to the code in a container image. */
export const PACKAGE_DATA_DIR = join(dirname(fileURLToPath(import.meta.url)), '../data');

const configured = (value: string | undefined): string | undefined => value?.trim() || undefined;

function resolveDataDir(env: NodeJS.ProcessEnv): string {
  return configured(env.NEXUS_HEMS_DATA_DIR) ?? PACKAGE_DATA_DIR;
}

/** Everything that must survive a restart: write-ahead log, audits, mapping files. */
export const DATA_DIR = resolveDataDir(process.env);

/** Dead-letter queue and other runtime state; inside the data directory when that is configured. */
export const API_RUNTIME_DIR =
  configured(process.env.NEXUS_API_RUNTIME_DIR) ??
  (configured(process.env.NEXUS_HEMS_DATA_DIR)
    ? join(DATA_DIR, 'runtime')
    : join(process.cwd(), '.runtime', 'api'));

export const COMMAND_AUDIT_PATH = join(DATA_DIR, 'command-audit.ndjson');
export const DECISION_AUDIT_PATH = join(DATA_DIR, 'audit.ndjson');
export const DEAD_LETTER_QUEUE_PATH = join(API_RUNTIME_DIR, 'dead-letter.ndjson');

/**
 * Path of an operator-provided file in the data directory. Before `NEXUS_HEMS_DATA_DIR` applied to
 * these files they were read from the package directory, so a file that exists only there still counts.
 */
export function resolveDataFile(
  name: string,
  env: NodeJS.ProcessEnv = process.env,
  oldDir: string = PACKAGE_DATA_DIR,
): string {
  const path = join(resolveDataDir(env), name);
  const oldPath = join(oldDir, name);
  if (path === oldPath || existsSync(path) || !existsSync(oldPath)) return path;
  console.warn(`[Storage] ${name} read from its old location ${oldPath}; move it to ${path}`);
  return oldPath;
}
