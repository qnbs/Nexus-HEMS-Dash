import { SET_EV_POWER_ERROR } from '@nexus-hems/shared-types';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  clearProtocolCommandHandlers,
  dispatchProtocolCommand,
  getProtocolCommandHandlerCount,
  registerCommandCapableAdapter,
  registerProtocolCommandHandler,
  unregisterCommandCapableAdapter,
  unregisterProtocolCommandHandler,
} from './ProtocolCommandRouter.js';
import type { IProtocolCommandHandler, ProtocolCommandRequest } from './protocol-command.js';
import { isProtocolCommandHandler } from './protocol-command.js';

function stubHandler(
  id: string,
  supported: string[],
  result: { handled?: boolean; success: boolean; error?: string },
): IProtocolCommandHandler & {
  readonly id: string;
  sendCommand: ReturnType<typeof vi.fn>;
} {
  const sendCommand = vi.fn(async (_command: ProtocolCommandRequest) => ({
    handled: result.handled ?? true,
    success: result.success,
    adapterId: id,
    ...(result.error ? { error: result.error } : {}),
  }));
  return {
    id,
    supportsCommand: (type) => supported.includes(type),
    sendCommand,
  };
}

describe('ProtocolCommandRouter', () => {
  afterEach(() => {
    clearProtocolCommandHandlers();
  });

  it('returns handled:false when no handlers are registered', async () => {
    const result = await dispatchProtocolCommand({ type: 'SET_EV_POWER', value: 1000 });
    expect(result).toEqual({ handled: false, success: false });
  });

  it('dispatches to the sole handler that supports the command type', async () => {
    const openems = stubHandler('openems', ['SET_BATTERY_POWER'], { success: true });
    const ocpp = stubHandler('ocpp', ['SET_EV_POWER'], { success: true });
    registerProtocolCommandHandler(openems);
    registerProtocolCommandHandler(ocpp);

    const result = await dispatchProtocolCommand({ type: 'SET_EV_POWER', value: 7200 });
    expect(result).toEqual({ handled: true, success: true, adapterId: 'ocpp' });
    expect(ocpp.sendCommand).toHaveBeenCalledTimes(1);
    expect(openems.sendCommand).not.toHaveBeenCalled();
    expect(getProtocolCommandHandlerCount()).toBe(2);
  });

  it('skips handlers that do not support the command type', async () => {
    registerProtocolCommandHandler(stubHandler('ha', ['START_CHARGING'], { success: true }));

    const result = await dispatchProtocolCommand({ type: 'SET_EV_CURRENT', value: 16 });
    expect(result).toEqual({ handled: false, success: false });
  });

  it('propagates handler failure as handled with success:false', async () => {
    registerProtocolCommandHandler(
      stubHandler('ocpp', ['STOP_CHARGING'], { success: false, error: 'No active transaction' }),
    );

    const result = await dispatchProtocolCommand({ type: 'STOP_CHARGING', value: true });
    expect(result.handled).toBe(true);
    expect(result.success).toBe(false);
    expect(result.error).toBe('No active transaction');
  });

  it('ignores duplicate handler registration', () => {
    const handler = stubHandler('dup', ['SET_EV_POWER'], { success: true });
    registerProtocolCommandHandler(handler);
    registerProtocolCommandHandler(handler);
    expect(getProtocolCommandHandlerCount()).toBe(1);
  });

  it('unregisters handlers explicitly', async () => {
    const handler = stubHandler('ocpp', ['SET_EV_POWER'], { success: true });
    registerProtocolCommandHandler(handler);
    unregisterProtocolCommandHandler(handler);
    const result = await dispatchProtocolCommand({ type: 'SET_EV_POWER', value: 1 });
    expect(result).toEqual({ handled: false, success: false });
  });

  it('registers only command-capable adapters', async () => {
    const capable = stubHandler('ocpp', ['SET_EV_POWER'], { success: true });
    registerCommandCapableAdapter(capable);
    registerCommandCapableAdapter({ id: 'telemetry-only' });
    expect(getProtocolCommandHandlerCount()).toBe(1);
    expect(isProtocolCommandHandler(capable)).toBe(true);

    const result = await dispatchProtocolCommand({ type: 'SET_EV_POWER', value: 5000 });
    expect(result.success).toBe(true);

    unregisterCommandCapableAdapter(capable);
    expect(getProtocolCommandHandlerCount()).toBe(0);
  });

  it('returns handled failure when the sole handler throws', async () => {
    registerProtocolCommandHandler({
      supportsCommand: () => true,
      sendCommand: async () => {
        throw new Error('transport down');
      },
    });

    const result = await dispatchProtocolCommand({ type: 'SET_EV_POWER', value: 1 });
    expect(result).toEqual({ handled: true, success: false, error: 'transport down' });
  });

  it('fails closed without invoking any handler when multiple handlers support an untargeted command (CID-002)', async () => {
    const ocpp = stubHandler('ocpp-csms-01', ['SET_EV_POWER'], { success: true });
    const ha = stubHandler('ha-ws-01', ['SET_EV_POWER'], { success: true });
    registerProtocolCommandHandler(ocpp);
    registerProtocolCommandHandler(ha);

    const result = await dispatchProtocolCommand({ type: 'SET_EV_POWER', value: 7200 });
    expect(result.handled).toBe(false);
    expect(result.success).toBe(false);
    expect(result.error).toMatch(/ambiguous/i);
    expect(result.error).toContain('ha-ws-01');
    expect(result.error).toContain('ocpp-csms-01');
    expect(ocpp.sendCommand).not.toHaveBeenCalled();
    expect(ha.sendCommand).not.toHaveBeenCalled();
  });

  it('gives actionable guidance when multiple unnamed handlers support an untargeted command (CID-002)', async () => {
    const sendA = vi.fn(async () => ({ handled: true, success: true }));
    const sendB = vi.fn(async () => ({ handled: true, success: true }));
    registerProtocolCommandHandler({ supportsCommand: () => true, sendCommand: sendA });
    registerProtocolCommandHandler({ id: '   ', supportsCommand: () => true, sendCommand: sendB });

    const result = await dispatchProtocolCommand({ type: 'SET_EV_POWER', value: 7200 });
    expect(result.handled).toBe(false);
    expect(result.success).toBe(false);
    expect(result.error).toMatch(/assign unique adapter ids/i);
    expect(sendA).not.toHaveBeenCalled();
    expect(sendB).not.toHaveBeenCalled();
  });

  it('routes strictly to targetAdapterId regardless of registration order (CID-002)', async () => {
    const ocpp = stubHandler('ocpp-csms-01', ['SET_EV_POWER'], { success: true });
    const ha = stubHandler('ha-ws-01', ['SET_EV_POWER'], { success: true });

    // Order A: ocpp first, ha second
    registerProtocolCommandHandler(ocpp);
    registerProtocolCommandHandler(ha);

    const targetedHa = await dispatchProtocolCommand({
      type: 'SET_EV_POWER',
      value: 6000,
      targetAdapterId: 'ha-ws-01',
    });
    expect(targetedHa).toEqual({ handled: true, success: true, adapterId: 'ha-ws-01' });
    expect(ha.sendCommand).toHaveBeenCalledTimes(1);
    expect(ocpp.sendCommand).not.toHaveBeenCalled();

    // Order B (inverted): ha first, ocpp second
    clearProtocolCommandHandlers();
    ha.sendCommand.mockClear();
    ocpp.sendCommand.mockClear();
    registerProtocolCommandHandler(ha);
    registerProtocolCommandHandler(ocpp);

    const targetedOcpp = await dispatchProtocolCommand({
      type: 'SET_EV_POWER',
      value: 7200,
      targetAdapterId: 'ocpp-csms-01',
      chargePointId: 'cp-garage',
    });
    expect(targetedOcpp).toEqual({ handled: true, success: true, adapterId: 'ocpp-csms-01' });
    expect(ocpp.sendCommand).toHaveBeenCalledTimes(1);
    expect(ocpp.sendCommand).toHaveBeenCalledWith({
      type: 'SET_EV_POWER',
      value: 7200,
      targetAdapterId: 'ocpp-csms-01',
      chargePointId: 'cp-garage',
    });
    expect(ha.sendCommand).not.toHaveBeenCalled();
  });

  it('fails closed when targetAdapterId is unknown or unregistered/stale (CID-002)', async () => {
    const ocpp = stubHandler('ocpp-csms-01', ['SET_EV_POWER'], { success: true });
    const stale = stubHandler('ocpp-csms-stale', ['SET_EV_POWER'], { success: true });
    registerProtocolCommandHandler(ocpp);
    registerProtocolCommandHandler(stale);
    unregisterProtocolCommandHandler(stale);

    const unknownResult = await dispatchProtocolCommand({
      type: 'SET_EV_POWER',
      value: 3000,
      targetAdapterId: 'nonexistent-adapter',
    });
    expect(unknownResult.handled).toBe(false);
    expect(unknownResult.success).toBe(false);
    expect(unknownResult.error).toMatch(/not registered/i);

    const staleResult = await dispatchProtocolCommand({
      type: 'SET_EV_POWER',
      value: 3000,
      targetAdapterId: 'ocpp-csms-stale',
    });
    expect(staleResult.handled).toBe(false);
    expect(staleResult.success).toBe(false);
    expect(staleResult.error).toMatch(/not registered/i);
    expect(ocpp.sendCommand).not.toHaveBeenCalled();
    expect(stale.sendCommand).not.toHaveBeenCalled();
  });

  it('fails closed when targetAdapterId does not support the command type (CID-002)', async () => {
    const openems = stubHandler('openems-01', ['SET_BATTERY_POWER'], { success: true });
    const ocpp = stubHandler('ocpp-csms-01', ['SET_EV_POWER'], { success: true });
    registerProtocolCommandHandler(openems);
    registerProtocolCommandHandler(ocpp);

    const result = await dispatchProtocolCommand({
      type: 'SET_EV_POWER',
      value: 5000,
      targetAdapterId: 'openems-01',
    });
    expect(result.handled).toBe(false);
    expect(result.success).toBe(false);
    expect(result.adapterId).toBe('openems-01');
    expect(result.error).toMatch(/does not support/i);
    expect(openems.sendCommand).not.toHaveBeenCalled();
    expect(ocpp.sendCommand).not.toHaveBeenCalled();
  });

  it('fails closed when multiple registered handlers share the same targetAdapterId (CID-002)', async () => {
    const first = stubHandler('ocpp-dup', ['SET_EV_POWER'], { success: true });
    const second = stubHandler('ocpp-dup', ['SET_EV_POWER'], { success: true });
    registerProtocolCommandHandler(first);
    registerProtocolCommandHandler(second);

    const result = await dispatchProtocolCommand({
      type: 'SET_EV_POWER',
      value: 4000,
      targetAdapterId: 'ocpp-dup',
    });
    expect(result.handled).toBe(false);
    expect(result.success).toBe(false);
    expect(result.error).toMatch(/ambiguous/i);
    expect(first.sendCommand).not.toHaveBeenCalled();
    expect(second.sendCommand).not.toHaveBeenCalled();
  });

  it('never falls through to another handler when the targeted handler throws or returns handled:false (CID-002)', async () => {
    const throwingSend = vi.fn(async () => {
      throw new Error('boom');
    });
    const primary: IProtocolCommandHandler = {
      id: 'ocpp-csms-01',
      supportsCommand: (type) => type === 'SET_EV_POWER',
      sendCommand: throwingSend,
    };
    const fallback = stubHandler('ha-ws-01', ['SET_EV_POWER'], { success: true });
    registerProtocolCommandHandler(primary);
    registerProtocolCommandHandler(fallback);

    const throwResult = await dispatchProtocolCommand({
      type: 'SET_EV_POWER',
      value: 5000,
      targetAdapterId: 'ocpp-csms-01',
    });
    expect(throwResult).toEqual({
      handled: true,
      success: false,
      adapterId: 'ocpp-csms-01',
      error: 'boom',
    });
    expect(throwingSend).toHaveBeenCalledTimes(1);
    expect(fallback.sendCommand).not.toHaveBeenCalled();

    clearProtocolCommandHandlers();
    fallback.sendCommand.mockClear();
    const passthrough = stubHandler('ocpp-csms-01', ['SET_EV_POWER'], {
      handled: false,
      success: false,
    });
    registerProtocolCommandHandler(passthrough);
    registerProtocolCommandHandler(fallback);

    const unhandledResult = await dispatchProtocolCommand({
      type: 'SET_EV_POWER',
      value: 5000,
      targetAdapterId: 'ocpp-csms-01',
    });
    expect(unhandledResult).toEqual({
      handled: false,
      success: false,
      adapterId: 'ocpp-csms-01',
    });
    expect(passthrough.sendCommand).toHaveBeenCalledTimes(1);
    expect(fallback.sendCommand).not.toHaveBeenCalled();
  });

  it('rejects invalid command payloads before dispatching', async () => {
    registerProtocolCommandHandler(stubHandler('ocpp', ['SET_EV_POWER'], { success: true }));

    const result = await dispatchProtocolCommand({
      type: 'SET_EV_POWER',
      value: true as unknown as number,
    });
    expect(result).toEqual({
      handled: false,
      success: false,
      error: SET_EV_POWER_ERROR,
    });
    expect(getProtocolCommandHandlerCount()).toBe(1);
  });
});
