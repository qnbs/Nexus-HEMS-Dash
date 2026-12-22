import { describe, expect, it, vi } from 'vitest';
import { OCPP21Adapter } from '../core/adapters/OCPP21Adapter';

interface MockSocket {
  readyState: number;
  sent: string[];
  send: (payload: string) => void;
}

type OcppAdapterInternal = {
  ws: MockSocket | null;
  remoteStartIdCounter: number;
  pendingCalls: Map<
    string,
    {
      action: string;
      resolve: (value: Record<string, unknown>) => void;
      reject: (reason?: unknown) => void;
      timer: ReturnType<typeof setTimeout>;
    }
  >;
  sendRemoteStart: () => boolean;
  cleanupPendingCalls: () => void;
  handleMessage: (msg: unknown[]) => void;
};

function createMockSocket(): MockSocket {
  const sent: string[] = [];
  return {
    readyState: WebSocket.OPEN,
    sent,
    send: vi.fn((payload: string) => {
      sent.push(payload);
    }),
  };
}

describe('OCPP21Adapter remoteStartId lifecycle (CID-006)', () => {
  it('emits monotonic signed-32-bit remoteStartId values across consecutive calls', () => {
    const adapter = new OCPP21Adapter();
    const internal = adapter as unknown as OcppAdapterInternal;
    const ws = createMockSocket();
    internal.ws = ws;

    expect(internal.sendRemoteStart()).toBe(true);
    expect(internal.sendRemoteStart()).toBe(true);

    expect(ws.sent).toHaveLength(2);
    const first = JSON.parse(ws.sent[0]!) as [number, string, string, { remoteStartId: number }];
    const second = JSON.parse(ws.sent[1]!) as [number, string, string, { remoteStartId: number }];

    expect(first[2]).toBe('RequestStartTransaction');
    expect(second[2]).toBe('RequestStartTransaction');
    expect(Number.isInteger(first[3].remoteStartId)).toBe(true);
    // A fixed first value would repeat after every page reload.
    expect(first[3].remoteStartId).toBeGreaterThan(1);
    expect(second[3].remoteStartId).toBe(first[3].remoteStartId + 1);
    expect(second[3].remoteStartId).toBeLessThanOrEqual(0x7fff_ffff);

    internal.cleanupPendingCalls();
  });

  it('wraps remoteStartId cleanly from 0x7fff_ffff back to 1', () => {
    const adapter = new OCPP21Adapter();
    const internal = adapter as unknown as OcppAdapterInternal;
    const ws = createMockSocket();
    internal.ws = ws;
    internal.remoteStartIdCounter = 0x7fff_fffe;

    expect(internal.sendRemoteStart()).toBe(true);
    expect(internal.sendRemoteStart()).toBe(true);

    const atMax = JSON.parse(ws.sent[0]!) as [number, string, string, { remoteStartId: number }];
    const wrapped = JSON.parse(ws.sent[1]!) as [number, string, string, { remoteStartId: number }];

    expect(atMax[3].remoteStartId).toBe(0x7fff_ffff);
    expect(wrapped[3].remoteStartId).toBe(1);

    internal.cleanupPendingCalls();
  });

  it('isolates pending calls across reconnect while keeping remoteStartId monotonic', async () => {
    const adapter = new OCPP21Adapter();
    const internal = adapter as unknown as OcppAdapterInternal;

    const ws1 = createMockSocket();
    internal.ws = ws1;
    internal.remoteStartIdCounter = 41;
    const inFlight = adapter.call('RequestStartTransaction', { evseId: 1, remoteStartId: 41 });
    const firstMsgId = (JSON.parse(ws1.sent[0]!) as [number, string])[1];

    internal.cleanupPendingCalls();
    await expect(inFlight).rejects.toThrow('Connection closed');
    expect(internal.pendingCalls.size).toBe(0);

    // Simulate reconnect with a fresh socket
    const ws2 = createMockSocket();
    internal.ws = ws2;
    expect(internal.sendRemoteStart()).toBe(true);
    const secondCall = JSON.parse(ws2.sent[0]!) as [
      number,
      string,
      string,
      { remoteStartId: number },
    ];

    expect(secondCall[1]).not.toBe(firstMsgId);
    expect(secondCall[3].remoteStartId).toBe(42);

    // Late response for stale messageId must not resolve or disturb the new pending call
    internal.handleMessage([3, firstMsgId, { status: 'Accepted' }]);
    expect(internal.pendingCalls.has(secondCall[1])).toBe(true);

    internal.cleanupPendingCalls();
  });
});
