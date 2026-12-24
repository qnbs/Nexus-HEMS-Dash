import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import express from 'express';
import supertest from 'supertest';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CommandAuditEntry } from '../data/command-audit.js';

const entry: CommandAuditEntry = {
  ts: 1,
  clientId: 'c',
  scope: 'readwrite',
  commandType: 'SET_BATTERY_POWER',
  value: 1,
  outcome: 'accepted',
  mode: 'mock',
};
const decision = {
  ts: 1,
  action: 'hold',
  reason: 'test',
  priceEurKwh: 0.3,
  socPercent: 50,
  pvPowerW: 0,
  inverterLimitW: 0,
};
const deadLetter = {
  ts: 1,
  source: 'test',
  rawPayload: '{}',
  error: 'test',
  protocol: 'evcc' as const,
};

let root: string;
let dataDir: string;

/** Loads the modules fresh, because the directories are resolved once at startup. */
async function load() {
  vi.resetModules();
  return {
    paths: await import('../runtime-paths.js'),
    storage: await import('../services/storage-health.js'),
    audit: await import('../data/command-audit.js'),
    decisions: await import('../data/audit-log.js'),
    dlq: await import('../protocols/protocol-dlq.js'),
    metrics: await import('../middleware/metrics.js'),
    health: await import('../routes/health.routes.js'),
  };
}

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'nexus-storage-'));
  dataDir = join(root, 'data');
  vi.stubEnv('NEXUS_HEMS_DATA_DIR', dataDir);
  vi.stubEnv('NEXUS_API_RUNTIME_DIR', '');
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
  vi.spyOn(console, 'warn').mockImplementation(() => undefined);
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  rmSync(root, { recursive: true, force: true });
});

describe('storage location', () => {
  it('keeps both audits and the dead-letter queue in the configured data directory', async () => {
    const { audit, decisions, dlq } = await load();
    audit.writeCommandAuditEntry(entry);
    decisions.writeAuditEntry(decision);
    dlq.writeToProtocolDLQ(deadLetter);
    await new Promise((resolve) => setImmediate(resolve));

    expect(existsSync(join(dataDir, 'command-audit.ndjson'))).toBe(true);
    expect(existsSync(join(dataDir, 'audit.ndjson'))).toBe(true);
    expect(existsSync(join(dataDir, 'runtime', 'dead-letter.ndjson'))).toBe(true);
    expect(audit.readRecentCommandAudit()).toEqual([entry]);
  });

  it('keeps the previous defaults when nothing is configured', async () => {
    vi.stubEnv('NEXUS_HEMS_DATA_DIR', ' ');
    const { paths } = await load();
    expect(paths.DATA_DIR).toBe(paths.PACKAGE_DATA_DIR);
    expect(paths.PACKAGE_DATA_DIR).toMatch(/apps\/api\/data$/);
    expect(paths.API_RUNTIME_DIR).toBe(join(process.cwd(), '.runtime', 'api'));
  });

  it('prefers an explicit runtime directory', async () => {
    vi.stubEnv('NEXUS_API_RUNTIME_DIR', join(root, 'rt'));
    const { paths } = await load();
    expect(paths.DEAD_LETTER_QUEUE_PATH).toBe(join(root, 'rt', 'dead-letter.ndjson'));
  });

  it('reads a mapping file from the data directory, else from the old location', async () => {
    const { paths } = await load();
    const old = join(root, 'old');
    mkdirSync(old);
    mkdirSync(dataDir);
    const find = () => paths.resolveDataFile('ha-entity-map.json', process.env, old);

    expect(find()).toBe(join(dataDir, 'ha-entity-map.json'));
    writeFileSync(join(old, 'ha-entity-map.json'), '[]');
    expect(find()).toBe(join(old, 'ha-entity-map.json'));
    expect(console.warn).toHaveBeenCalledWith(expect.stringContaining('old location'));
    writeFileSync(join(dataDir, 'ha-entity-map.json'), '[]');
    expect(find()).toBe(join(dataDir, 'ha-entity-map.json'));
  });

  it('names audit files left behind at the old location', async () => {
    const { storage } = await load();
    const old = join(root, 'old');
    mkdirSync(old);
    writeFileSync(join(old, 'command-audit.ndjson'), '{}\n');
    expect(storage.findOrphanedFiles(old)).toEqual([join(old, 'command-audit.ndjson')]);
    expect(storage.findOrphanedFiles(dataDir)).toEqual([]);
  });
});

describe('storage health', () => {
  // A file in place of the directory fails for every user, including root in a CI container.
  const blockDataDir = () => writeFileSync(dataDir, 'not a directory');
  const healthOf = async (modules: Awaited<ReturnType<typeof load>>) =>
    (
      await supertest(express().use(modules.health.createHealthRoutes()))
        .get('/api/health')
        .expect(200)
    ).body.storage;

  it('reports a writable directory and leaves no probe file behind', async () => {
    const modules = await load();
    expect(modules.storage.initializeStorage()).toBe(true);
    expect(await healthOf(modules)).toEqual({ writable: true, writeErrors: 0 });
    expect(modules.metrics.renderPrometheusText()).toMatch(
      /hems_storage_writable\{[^}]*directory="data"[^}]*\} 1/,
    );
    const { readdirSync } = await import('node:fs');
    expect(readdirSync(dataDir)).toEqual(['runtime']);
  });

  it('counts failed writes and reports them without exposing paths', async () => {
    blockDataDir();
    const modules = await load();
    expect(modules.storage.initializeStorage()).toBe(false);
    modules.audit.writeCommandAuditEntry(entry);
    modules.dlq.writeToProtocolDLQ(deadLetter);
    await new Promise((resolve) => setImmediate(resolve));

    const health = await healthOf(modules);
    expect(health).toEqual({ writable: false, writeErrors: 2 });
    const metrics = modules.metrics.renderPrometheusText();
    expect(metrics).toMatch(/hems_storage_write_errors_total\{[^}]*store="command_audit"[^}]*\} 1/);
    expect(metrics).toMatch(/hems_storage_write_errors_total\{[^}]*store="dead_letter"[^}]*\} 1/);
  });

  it('notices a write failure at once and does not probe a failing disk on every request', async () => {
    const modules = await load();
    expect(modules.storage.getStorageHealth().writable).toBe(true);
    rmSync(dataDir, { recursive: true, force: true });
    blockDataDir();
    modules.audit.writeCommandAuditEntry(entry);
    expect(modules.storage.getStorageHealth().writable).toBe(false);

    rmSync(dataDir, { force: true });
    expect(modules.storage.getStorageHealth().writable).toBe(false);
    vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 6_000);
    expect(modules.storage.getStorageHealth().writable).toBe(true);
  });

  it('does not count failed dead letters towards the line cap', async () => {
    blockDataDir();
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const modules = await load();
    const flush = () => new Promise((resolve) => setImmediate(resolve));
    for (let i = 0; i < modules.dlq.MAX_PROTOCOL_DLQ_LINES; i += 1) {
      modules.dlq.writeToProtocolDLQ(deadLetter);
    }
    await flush();
    rmSync(dataDir, { force: true });
    modules.dlq.writeToProtocolDLQ(deadLetter);
    await flush();
    expect(readFileSync(modules.paths.DEAD_LETTER_QUEUE_PATH, 'utf8')).toContain('"source":"test"');
  });

  it('recovers once writing works again', async () => {
    blockDataDir();
    const modules = await load();
    modules.storage.initializeStorage();
    modules.audit.writeCommandAuditEntry(entry);
    rmSync(dataDir);
    vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 6_000);
    expect(await healthOf(modules)).toEqual({ writable: true, writeErrors: 1 });
    modules.audit.writeCommandAuditEntry(entry);
    expect(modules.audit.readRecentCommandAudit()).toHaveLength(1);
  });

  it('moves an oversized dead-letter queue aside before the next line', async () => {
    const runtime = join(dataDir, 'runtime');
    mkdirSync(runtime, { recursive: true });
    const file = join(runtime, 'dead-letter.ndjson');
    writeFileSync(file, `${'x'.repeat(11 * 1024 * 1024)}\n`);
    const { dlq } = await load();
    dlq.writeToProtocolDLQ(deadLetter);
    await new Promise((resolve) => setImmediate(resolve));
    expect(readFileSync(file, 'utf8')).toBe(`${JSON.stringify(deadLetter)}\n`);
    expect(existsSync(`${file}.1`)).toBe(true);
  });

  it('reports storage as not writable when only the audit file cannot be written', async () => {
    // A directory in place of the file fails for every user, including root.
    mkdirSync(join(dataDir, 'command-audit.ndjson'), { recursive: true });
    const { storage } = await load();
    expect(storage.getStorageHealth().writable).toBe(false);
  });
});
