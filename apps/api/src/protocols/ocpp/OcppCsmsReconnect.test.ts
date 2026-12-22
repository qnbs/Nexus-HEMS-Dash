/**
 * Reconnect and liveness behaviour of the CSMS gateway — real sockets, mock stations only.
 *
 * A half-open station is simulated by pausing the client's TCP socket: the connection stays
 * open for the server, but the station answers neither pings nor calls.
 */

import type { Server } from 'node:http';
import { connect as connectTcp, type Socket } from 'node:net';
import { afterEach, describe, expect, it, vi } from 'vitest';
import WebSocket, { type WebSocketServer } from 'ws';
import {
  OcppCsmsProtocolAdapter,
  type OcppCsmsProtocolAdapterConfig,
} from './OcppCsmsProtocolAdapter.js';

const PROBE_MS = 250;
const NO_HEARTBEAT_MS = 60_000;

type Frame = [number, string, ...unknown[]];

interface Station {
  ws: WebSocket;
  calls: string[];
  closeCode: () => number | undefined;
}

let adapter: OcppCsmsProtocolAdapter;
let port: number;
const stations: Station[] = [];

async function startCsms(options: Partial<OcppCsmsProtocolAdapterConfig> = {}): Promise<void> {
  adapter = new OcppCsmsProtocolAdapter({
    id: 'reconnect-csms',
    host: '127.0.0.1',
    port: 0,
    pingIntervalMs: NO_HEARTBEAT_MS,
    livenessProbeTimeoutMs: PROBE_MS,
    ...options,
  });
  await adapter.connect();
  port = adapter.getBoundPort() ?? 0;
}

/** Opens a station that accepts every call; `firstFrame` is sent as soon as the socket opens. */
async function openStation(path: string, firstFrame?: Frame): Promise<Station> {
  const ws = new WebSocket(`ws://127.0.0.1:${port}/${path}`, 'ocpp2.0.1');
  let code: number | undefined;
  const station: Station = { ws, calls: [], closeCode: () => code };
  stations.push(station);
  ws.on('close', (closeCode) => {
    code = closeCode;
  });
  ws.on('message', (data) => {
    const msg = JSON.parse(String(data)) as Frame;
    if (msg[0] !== 2) return;
    station.calls.push(String(msg[2]));
    ws.send(JSON.stringify([3, msg[1], { status: 'Accepted' }]));
  });
  await new Promise<void>((resolve, reject) => {
    ws.once('open', () => {
      if (firstFrame) ws.send(JSON.stringify(firstFrame));
      resolve();
    });
    ws.once('error', reject);
  });
  return station;
}

function makeHalfOpen(station: Station): void {
  (station.ws as unknown as { _socket: { pause: () => void } })._socket.pause();
}

function boot(serialNumber: string): Frame {
  const chargingStation = { model: 'Mock', vendorName: 'Mock', serialNumber };
  return [2, `boot-${serialNumber}`, 'BootNotification', { reason: 'PowerUp', chargingStation }];
}

async function request(station: Station, frame: Frame): Promise<Record<string, unknown>> {
  const reply = replyTo(station, frame[1]);
  station.ws.send(JSON.stringify(frame));
  return reply;
}

function replyTo(station: Station, messageId: string): Promise<Record<string, unknown>> {
  return new Promise((resolve) => {
    const onMessage = (data: WebSocket.RawData): void => {
      const msg = JSON.parse(String(data)) as Frame;
      if (msg[0] !== 3 || msg[1] !== messageId) return;
      station.ws.off('message', onMessage);
      resolve(msg[2] as Record<string, unknown>);
    };
    station.ws.on('message', onMessage);
  });
}

const limitTo = (chargePointId: string, value = 7_000) =>
  adapter.sendCommand({ type: 'SET_EV_POWER', value, chargePointId });

const settle = (ms = PROBE_MS * 3) => new Promise((resolve) => setTimeout(resolve, ms));

afterEach(async () => {
  for (const { ws } of stations.splice(0)) ws.terminate();
  await adapter.disconnect();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe('OCPP CSMS reconnect after a half-open connection', () => {
  it('accepts the station again and sends the next command to the new connection', async () => {
    await startCsms();
    const lost = await openStation('CP-1');
    makeHalfOpen(lost);

    const back = await openStation('CP-1');
    await request(back, [2, 'hb-1', 'Heartbeat', {}]);

    expect(await limitTo('CP-1')).toMatchObject({ success: true });
    expect(back.calls).toEqual(['SetChargingProfile']);
    expect(back.ws.readyState).toBe(WebSocket.OPEN);
  });

  it('never displaces a station that still answers', async () => {
    await startCsms();
    const live = await openStation('CP-LIVE');
    const intruder = await openStation('CP-LIVE', boot('CP-LIVE'));

    await vi.waitFor(() => expect(intruder.closeCode()).toBe(1008));
    expect(await limitTo('CP-LIVE')).toMatchObject({ success: true });
    expect(live.calls).toEqual(['SetChargingProfile']);
    expect(intruder.calls).toEqual([]);
  });

  it('ends with exactly one session when two reconnects race', async () => {
    await startCsms();
    makeHalfOpen(await openStation('CP-RACE'));

    const racers = await Promise.all([openStation('CP-RACE'), openStation('CP-RACE')]);
    await settle();

    const open = racers.filter(({ ws }) => ws.readyState === WebSocket.OPEN);
    expect(open).toHaveLength(1);
    expect(racers.map((r) => r.closeCode()).filter(Boolean)).toEqual([1008]);
    expect(await limitTo('CP-RACE')).toMatchObject({ success: true });
    expect(open[0]?.calls).toEqual(['SetChargingProfile']);
  });

  it('answers a message the station sent while the old connection was checked', async () => {
    await startCsms();
    makeHalfOpen(await openStation('CP-EARLY'));

    const back = await openStation('CP-EARLY');
    const reply = replyTo(back, 'boot-CP-EARLY');
    back.ws.send(JSON.stringify(boot('CP-EARLY')));

    expect(await reply).toMatchObject({ status: 'Accepted' });
  });

  it('reports a command pending on the dead connection as unknown', async () => {
    await startCsms();
    makeHalfOpen(await openStation('CP-PENDING'));

    const pending = limitTo('CP-PENDING');
    await openStation('CP-PENDING');

    expect(await pending).toMatchObject({ success: false, dispatchOutcome: 'unknown' });
  });

  it('keeps the serial number of a station that reconnects without BootNotification', async () => {
    await startCsms();
    const lost = await openStation('CP-PATH');
    expect(await request(lost, boot('SERIAL-9'))).toMatchObject({ status: 'Accepted' });
    makeHalfOpen(lost);

    const back = await openStation('CP-PATH');
    await request(back, [2, 'hb-2', 'Heartbeat', {}]);

    expect(await limitTo('SERIAL-9')).toMatchObject({ success: true });
    expect(back.calls).toEqual(['SetChargingProfile']);
  });

  it('accepts BootNotification when the previous holder of the serial number is dead', async () => {
    await startCsms();
    const lost = await openStation('CP-OLD-URL');
    await request(lost, boot('SERIAL-7'));
    makeHalfOpen(lost);

    const back = await openStation('CP-NEW-URL');
    expect(await request(back, boot('SERIAL-7'))).toMatchObject({ status: 'Accepted' });
    expect(await limitTo('SERIAL-7')).toMatchObject({ success: true });
    expect(back.calls).toEqual(['SetChargingProfile']);
  });

  it('does not count the dead connection against the session limit', async () => {
    await startCsms({ maxSessions: 1 });
    makeHalfOpen(await openStation('CP-CAP'));

    const back = await openStation('CP-CAP');
    await request(back, [2, 'hb-3', 'Heartbeat', {}]);
    expect(back.ws.readyState).toBe(WebSocket.OPEN);
  });

  it('still lets stations without an identity in the URL register by serial number', async () => {
    await startCsms();
    const first = await openStation('ocpp');
    await request(first, boot('SERIAL-A'));
    const second = await openStation('ocpp');
    await request(second, boot('SERIAL-B'));

    expect(await limitTo('SERIAL-A')).toMatchObject({ success: true });
    expect(await limitTo('SERIAL-B')).toMatchObject({ success: true });
    expect([first.calls.length, second.calls.length]).toEqual([1, 1]);
  });

  it('admits several stations that have not told their identity yet', async () => {
    await startCsms({ path: '/ocpp' });
    const silent = await openStation('ocpp');
    const second = await openStation('ocpp');
    await settle();
    expect([silent, second].map((s) => s.ws.readyState)).toEqual([WebSocket.OPEN, WebSocket.OPEN]);

    expect(await request(second, boot('SN-2'))).toMatchObject({ status: 'Accepted' });
    expect(await request(silent, boot('SN-1'))).toMatchObject({ status: 'Accepted' });
    expect(await limitTo('SN-2')).toMatchObject({ success: true });
    expect(second.calls).toEqual(['SetChargingProfile']);
    expect(silent.calls).toEqual([]);
  });
});

describe('OCPP CSMS heartbeat', () => {
  it('drops a silent station and keeps one that answers', async () => {
    await startCsms({ pingIntervalMs: 100 });
    const live = await openStation('CP-OK');
    makeHalfOpen(await openStation('CP-SILENT'));
    await settle(600);

    expect(await limitTo('CP-SILENT')).toMatchObject({
      success: false,
      error: 'Charge point not found: CP-SILENT',
    });
    expect(live.ws.readyState).toBe(WebSocket.OPEN);
    expect(await limitTo('CP-OK')).toMatchObject({ success: true });
  });
});

describe('OCPP CSMS command outcome', () => {
  it('reports a missing answer as unknown and an explicit rejection as failed', async () => {
    await startCsms();
    const station = await openStation('CP-OUTCOME');
    station.ws.removeAllListeners('message');
    station.ws.once('message', (data) => {
      const msg = JSON.parse(String(data)) as Frame;
      station.ws.send(JSON.stringify([3, msg[1], { status: 'Rejected' }]));
    });
    const rejected = await limitTo('CP-OUTCOME');
    expect(rejected.success).toBe(false);
    expect(rejected.dispatchOutcome).not.toBe('unknown');

    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const silent = limitTo('CP-OUTCOME');
    await vi.advanceTimersByTimeAsync(10_000);
    expect(await silent).toMatchObject({ success: false, dispatchOutcome: 'unknown' });
  });
});

describe('OCPP CSMS shutdown (#389)', () => {
  /** The gateway's own listener; only the shutdown tests need to look behind the public API. */
  const internals = () => adapter as unknown as { server: Server; wss: WebSocketServer };

  it('stays closed when it is disconnected while still connecting', async () => {
    adapter = new OcppCsmsProtocolAdapter({ id: 'early-stop', host: '127.0.0.1', port: 0 });
    const connecting = adapter.connect();
    await adapter.disconnect();
    await connecting;

    expect(adapter.getBoundPort()).toBeUndefined();
    expect((await adapter.healthCheck()).status).toBe('offline');
  });

  it('has destroyed the socket of a station that never answers the closing handshake', async () => {
    await startCsms();
    makeHalfOpen(await openStation('CP-STALLED'));
    const sockets = [...internals().wss.clients].map(
      (ws) => (ws as unknown as { _socket: Socket })._socket,
    );
    expect(sockets.map((socket) => socket.destroyed)).toEqual([false]);

    await adapter.disconnect();
    expect(sockets.map((socket) => socket.destroyed)).toEqual([true]);
  }, 10_000);

  it('does not report success on a retry while the listener is still open', async () => {
    await startCsms();
    const { server } = internals();
    const realClose = server.close.bind(server);
    let onClosed: ((err?: Error) => void) | undefined;
    vi.spyOn(server, 'close').mockImplementationOnce((callback) => {
      onClosed = callback;
      return server;
    });

    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const first = expect(adapter.disconnect()).rejects.toThrow('did not close');
    await vi.advanceTimersByTimeAsync(10_000);
    await first;
    vi.useRealTimers();
    await expect(adapter.connect()).rejects.toThrow('still shutting down');

    let retried = false;
    const retry = adapter.disconnect().then(() => {
      retried = true;
    });
    await settle(50);
    expect(retried).toBe(false);

    realClose(onClosed);
    await retry;
    expect(adapter.getBoundPort()).toBeUndefined();
  });

  it('leaves no heartbeat or probe timer behind when it stops during a check', async () => {
    const probeMs = 4_321;
    const intervals = vi.spyOn(globalThis, 'setInterval');
    const timeouts = vi.spyOn(globalThis, 'setTimeout');
    await startCsms({ livenessProbeTimeoutMs: probeMs });
    const lost = await openStation('CP-STOP');
    makeHalfOpen(lost);
    await openStation('CP-STOP');
    await vi.waitFor(() => expect(timeouts.mock.calls.some(([, ms]) => ms === probeMs)).toBe(true));

    lost.ws.terminate();
    await adapter.disconnect();

    const isStopped = (timer: unknown) => (timer as { _destroyed: boolean })._destroyed;
    const heartbeat = intervals.mock.calls.findIndex(([, ms]) => ms === NO_HEARTBEAT_MS);
    const probe = timeouts.mock.calls.findIndex(([, ms]) => ms === probeMs);
    expect(isStopped(intervals.mock.results[heartbeat]?.value)).toBe(true);
    expect(isStopped(timeouts.mock.results[probe]?.value)).toBe(true);
  });

  it('closes a TCP peer that never upgraded and frees the port', async () => {
    await startCsms();
    const peer = connectTcp(port, '127.0.0.1');
    peer.on('error', () => undefined);
    await new Promise<void>((resolve) => peer.once('connect', () => resolve()));
    await settle(50);
    const closed = new Promise<void>((resolve) => peer.once('close', () => resolve()));
    peer.resume();

    const started = Date.now();
    await adapter.disconnect();
    expect(Date.now() - started).toBeLessThan(2_000);
    await closed;

    await startCsms({ port });
    expect(adapter.getBoundPort()).toBe(port);
  });
});
