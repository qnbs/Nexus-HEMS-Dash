import { EventEmitter } from 'node:events';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { WebSocket } from 'ws';
import { OcppLivenessProbe } from './ocpp-liveness-probe.js';

function fakeSocket(): WebSocket {
  return Object.assign(new EventEmitter(), {
    readyState: WebSocket.OPEN,
    ping: vi.fn(),
  }) as unknown as WebSocket;
}

describe('OcppLivenessProbe', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('keeps a newer probe when the late timeout of a settled one runs', async () => {
    let lateTimeout: () => void = () => undefined;
    const timedOut = new Promise<void>((resolve) => {
      vi.spyOn(globalThis, 'setImmediate').mockImplementationOnce(((callback: () => void) => {
        lateTimeout = callback;
        resolve();
      }) as unknown as typeof setImmediate);
    });
    const ws = fakeSocket();
    const probe = new OcppLivenessProbe(5);

    const first = probe.check(ws);
    await timedOut;
    ws.emit('pong');
    expect(await first).toBe('alive');

    const second = probe.check(ws);
    lateTimeout();
    expect(probe.check(ws)).toBe(second);
    expect(ws.ping).toHaveBeenCalledTimes(2);

    ws.emit('pong');
    expect(await second).toBe('alive');
  });
});
