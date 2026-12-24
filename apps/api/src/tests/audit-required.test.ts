/**
 * Live commands need an audit entry before they are sent. Stopping a charging session is exempt.
 * The mode is mocked and the protocol handler is fake; no real adapter or device is involved.
 */

import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({ mode: 'live', auditPath: '' }));
vi.mock('../config/adapter-mode.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../config/adapter-mode.js')>()),
  getEffectiveAdapterMode: () => state.mode,
}));
vi.mock('../runtime-paths.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../runtime-paths.js')>()),
  get COMMAND_AUDIT_PATH() {
    return state.auditPath;
  },
}));

import {
  clearProtocolCommandHandlers,
  registerProtocolCommandHandler,
} from '../protocols/ProtocolCommandRouter.js';
import type { ProtocolCommandRequest } from '../protocols/protocol-command.js';
import { dispatchAuditedCommand } from '../services/audited-command-dispatch.js';

const ORIGIN = { clientId: 'operator-1', scope: 'readwrite', idempotencyKey: 'key-1' } as const;
const HEAT: ProtocolCommandRequest = { type: 'SET_HEAT_PUMP_POWER', value: 1500 };
const STOP: ProtocolCommandRequest = { type: 'STOP_CHARGING', value: true };

let dir: string;
const send = vi.fn(async () => ({ handled: true, success: true, adapterId: 'fake' }));
const outcomes = (): string[] =>
  readFileSync(state.auditPath, 'utf8')
    .trim()
    .split('\n')
    .map((line) => (JSON.parse(line) as { outcome: string }).outcome);

/** A path below a regular file can never be written. */
function breakAuditStorage(): void {
  writeFileSync(join(dir, 'file'), '');
  state.auditPath = join(dir, 'file', 'command-audit.ndjson');
}

describe('audit requirement for live commands', () => {
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'audit-required-'));
    state.mode = 'live';
    state.auditPath = join(dir, 'command-audit.ndjson');
    send.mockClear();
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    vi.spyOn(process.stdout, 'write').mockReturnValue(true);
    registerProtocolCommandHandler({ id: 'fake', supportsCommand: () => true, sendCommand: send });
  });

  afterEach(() => {
    clearProtocolCommandHandlers();
    vi.restoreAllMocks();
    rmSync(dir, { recursive: true, force: true });
  });

  it('records the attempt before the command is sent', async () => {
    send.mockImplementationOnce(async () => {
      expect(outcomes()).toEqual(['attempted']);
      return { handled: true, success: true, adapterId: 'fake' };
    });
    expect(await dispatchAuditedCommand(HEAT, ORIGIN)).toMatchObject({ success: true });
    expect(outcomes()).toEqual(['attempted', 'accepted']);
  });

  it('does not send a live command that cannot be recorded', async () => {
    breakAuditStorage();
    const result = await dispatchAuditedCommand(HEAT, ORIGIN);
    expect(send).not.toHaveBeenCalled();
    expect(result).toMatchObject({ handled: true, success: false });
    expect(result.error).toContain('audit');
    expect(result.dispatchOutcome ?? 'confirmed_failure').toBe('confirmed_failure');
  });

  it('still stops a charging session and reports the missing record', async () => {
    breakAuditStorage();
    expect(await dispatchAuditedCommand(STOP, ORIGIN)).toMatchObject({ success: true });
    expect(send).toHaveBeenCalledTimes(1);
    expect(process.stdout.write).toHaveBeenCalledWith(
      expect.stringMatching(/without an audit entry.*STOP_CHARGING/),
    );
  });

  it('accepts live commands again once the storage works', async () => {
    breakAuditStorage();
    await dispatchAuditedCommand(HEAT, ORIGIN);
    state.auditPath = join(dir, 'command-audit.ndjson');
    expect(await dispatchAuditedCommand(HEAT, ORIGIN)).toMatchObject({ success: true });
  });

  it('leaves mock mode unchanged', async () => {
    state.mode = 'mock';
    expect(await dispatchAuditedCommand(HEAT, ORIGIN)).toMatchObject({ success: true });
    expect(outcomes()).toEqual(['accepted']);
    breakAuditStorage();
    expect(await dispatchAuditedCommand(HEAT, ORIGIN)).toMatchObject({ success: true });
  });

  it.each([
    'SET_BATTERY_POWER',
    'SET_BATTERY_MODE',
  ] as const)('never sends %s to real hardware', async (type) => {
    const result = await dispatchAuditedCommand({ type, value: 0 }, ORIGIN);
    expect(send).not.toHaveBeenCalled();
    expect(result).toMatchObject({ success: false, dispatchOutcome: 'confirmed_failure' });
    expect(result.error).toMatch(/blocked on real hardware/);
    expect(outcomes()).toEqual(['rejected_dispatch']);
  });
});
