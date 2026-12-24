/** Limiting the size of an audit file must neither lose entries in a crash nor read the file. */

import * as realFs from 'node:fs';
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CommandAuditEntry } from '../data/command-audit.js';

type Fs = typeof import('node:fs');
const calls = vi.hoisted(() => ({ read: 0, crash: false, afterRename: false }));

/** Dies like a killed process: the call takes effect only as far as the system got. */
class Crash extends Error {}
vi.mock('node:fs', async (importOriginal) => {
  const fs = await importOriginal<Fs>();
  const writeFileSyncMock: Fs['writeFileSync'] = (file, data, options) => {
    if (!calls.crash) return fs.writeFileSync(file, data, options);
    fs.writeFileSync(file, '');
    throw new Crash('killed after the file was truncated');
  };
  const renameSyncMock: Fs['renameSync'] = (from, to) => {
    if (calls.crash && !calls.afterRename) throw new Crash('killed before the rename');
    fs.renameSync(from, to);
    if (calls.crash) throw new Crash('killed after the rename');
  };
  const readFileSyncMock = ((...args: Parameters<Fs['readFileSync']>) => {
    calls.read += 1;
    return fs.readFileSync(...args);
  }) as Fs['readFileSync'];
  const mocked = {
    ...fs,
    writeFileSync: writeFileSyncMock,
    renameSync: renameSyncMock,
    readFileSync: readFileSyncMock,
  };
  return { ...mocked, default: mocked };
});

const entry = (ts: number, reason?: string): CommandAuditEntry => ({
  ts,
  clientId: 'c',
  scope: 'readwrite',
  commandType: 'SET_BATTERY_POWER',
  value: 1,
  outcome: 'accepted',
  mode: 'mock',
  ...(reason === undefined ? {} : { reason }),
});

const BIG = 'x'.repeat(1024 * 1024);
let dir: string;
let file: string;

async function load() {
  vi.resetModules();
  return import('../data/command-audit.js');
}
const timestamps = (entries: CommandAuditEntry[]) => entries.map(({ ts }) => ts);
/** Eleven entries of 1 MB, which is above the limit of 10 MB. */
const fill = () =>
  writeFileSync(
    file,
    Array.from({ length: 11 }, (_, i) => `${JSON.stringify(entry(i, BIG))}\n`).join(''),
  );

describe('size limit of the audit file', () => {
  beforeEach(() => {
    calls.crash = false;
    calls.afterRename = false;
    dir = mkdtempSync(join(tmpdir(), 'audit-rotation-'));
    file = join(dir, 'command-audit.ndjson');
    vi.stubEnv('NEXUS_HEMS_DATA_DIR', dir);
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
  });

  afterEach(() => {
    calls.crash = false;
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
    rmSync(dir, { recursive: true, force: true });
  });

  it.each([
    ['before', false],
    ['after', true],
  ])('keeps every entry when the process dies %s the switch to a new file', async (_when, afterRename) => {
    const audit = await load();
    fill();
    calls.crash = true;
    calls.afterRename = afterRename;
    audit.writeCommandAuditEntry(entry(11));
    calls.crash = false;

    const restarted = await load();
    restarted.writeCommandAuditEntry(entry(12));
    const kept = timestamps(restarted.readRecentCommandAudit(100));
    expect(kept).toEqual(expect.arrayContaining(Array.from({ length: 11 }, (_, i) => i)));
    expect(kept[0]).toBe(12);
  });

  it('does not read the audit file when a command is recorded', async () => {
    const audit = await load();
    fill();
    calls.read = 0;
    for (let i = 11; i < 16; i += 1) audit.writeCommandAuditEntry(entry(i));
    expect(calls.read).toBe(0);
    expect(timestamps(audit.readRecentCommandAudit(6))).toEqual([15, 14, 13, 12, 11, 10]);
  });

  it('limits the disk space to the current and one previous file', async () => {
    const audit = await load();
    for (let i = 0; i < 35; i += 1) audit.writeCommandAuditEntry(entry(i, BIG));
    const names = readdirSync(dir).sort();
    expect(names).toEqual(['command-audit.ndjson', 'command-audit.ndjson.1']);
    for (const name of names) {
      expect(realFs.statSync(join(dir, name)).size).toBeLessThan(12 * 1024 * 1024);
    }
    const kept = timestamps(audit.readRecentCommandAudit(100));
    expect(kept.length).toBeGreaterThanOrEqual(10);
    expect(kept).toEqual(Array.from({ length: kept.length }, (_, i) => 34 - i));
  });

  it('still shows the other entries when a crash left an incomplete line', async () => {
    const audit = await load();
    writeFileSync(file, `${JSON.stringify(entry(1))}\n{"ts":2,"cli`);
    audit.writeCommandAuditEntry(entry(3));
    expect(timestamps(audit.readRecentCommandAudit())).toEqual([3, 1]);
    expect(readFileSync(file, 'utf8')).toContain('{"ts":2,"cli\n');
  });
});
