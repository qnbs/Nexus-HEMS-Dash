/**
 * Every way a command can enter the API must leave exactly one entry with its result, whatever the
 * outcome. A command sent in live mode also leaves an entry before it is sent.
 * Live mode is simulated with a fake protocol handler; no real adapter or device is involved.
 */

import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import supertest from 'supertest';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { WebSocket, WebSocketServer } from 'ws';
import type { CommandAuditEntry } from '../data/command-audit.js';
import type { ProtocolCommandResult } from '../protocols/protocol-command.js';

const entries = vi.hoisted((): CommandAuditEntry[] => []);
vi.mock('../data/command-audit.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../data/command-audit.js')>()),
  writeCommandAuditEntry: (entry: CommandAuditEntry) => {
    entries.push(entry);
    return true;
  },
}));

const SRC_DIR = join(dirname(fileURLToPath(import.meta.url)), '..');
const COMMAND_ID = '33333333-3333-4333-8333-333333333333';
const KEY = 'audit-key-1';

let modules: {
  routes: typeof import('../routes/commands.routes.js');
  modbus: typeof import('../routes/modbus.routes.js');
  jwt: typeof import('../jwt-utils.js');
  ws: typeof import('../ws/energy.ws.js');
  router: typeof import('../protocols/ProtocolCommandRouter.js');
  ledger: typeof import('../services/physical-command-ledger.js');
  cache: typeof import('../data/idempotency-cache.js');
};
let send: ReturnType<typeof vi.fn<() => Promise<ProtocolCommandResult>>>;

beforeAll(async () => {
  vi.stubEnv('NODE_ENV', 'production');
  vi.stubEnv('JWT_SECRET', 'nexus-hems-ci-fixture-jwt-signing-key-not-a-real-credential');
  vi.resetModules();
  modules = {
    routes: await import('../routes/commands.routes.js'),
    modbus: await import('../routes/modbus.routes.js'),
    jwt: await import('../jwt-utils.js'),
    ws: await import('../ws/energy.ws.js'),
    router: await import('../protocols/ProtocolCommandRouter.js'),
    ledger: await import('../services/physical-command-ledger.js'),
    cache: await import('../data/idempotency-cache.js'),
  };
}, 60_000);

beforeEach(() => {
  vi.stubEnv('NODE_ENV', 'production');
  vi.stubEnv('JWT_SECRET', 'nexus-hems-ci-fixture-jwt-signing-key-not-a-real-credential');
  entries.length = 0;
  send = vi.fn(async () => ({ handled: true, success: true, adapterId: 'fake-heat-pump' }));
  modules.router.registerProtocolCommandHandler({
    id: 'fake-heat-pump',
    supportsCommand: (type) => type === 'SET_HEAT_PUMP_POWER',
    sendCommand: () => send(),
  });
});

afterEach(() => {
  modules.router.clearProtocolCommandHandlers();
  modules.ledger.resetPhysicalCommandLedgerForTests();
  modules.cache.clearIdempotencyCacheForTests();
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

function simulateLiveMode(): void {
  vi.stubEnv('ADAPTER_MODE', 'live');
  vi.stubEnv('ALLOW_LIVE_HARDWARE', 'true');
}

const ledgerRejects = () =>
  vi
    .spyOn(modules.ledger, 'completePhysicalCommandReplay')
    .mockResolvedValue('rejected_no_pending');

describe('REST replay audit', () => {
  async function replay(
    options: { scope?: 'read' | 'readwrite'; body?: object; header?: string } = {},
  ): Promise<number> {
    const token = await modules.jwt.signToken(
      { sub: 'operator-1', scope: options.scope ?? 'readwrite' },
      '1h',
    );
    const createdAt = Date.now();
    const app = express().use(express.json()).use(modules.routes.createCommandsRoutes());
    const request = supertest(app)
      .post('/api/commands/replay')
      .set('Authorization', `Bearer ${token}`);
    if (options.header) request.set('X-Idempotency-Key', options.header);
    const response = await request.send({
      type: 'hp-control',
      payload: { powerW: 1500 },
      envelope: {
        commandId: COMMAND_ID,
        idempotencyKey: KEY,
        createdAt,
        expiresAt: createdAt + 300_000,
      },
      ...options.body,
    });
    return response.status;
  }

  const identified = {
    clientId: 'operator-1',
    commandType: 'SET_HEAT_PUMP_POWER',
    value: 1500,
    commandId: COMMAND_ID,
    idempotencyKey: KEY,
    eventId: expect.stringMatching(/^[0-9a-f-]{36}$/),
  };

  it.each([
    ['success', { handled: true, success: true, adapterId: 'fake-heat-pump' }, 200, 'accepted'],
    ['failure', { handled: true, success: false, error: 'refused' }, 502, 'rejected_dispatch'],
    [
      'unknown result',
      { handled: true, success: false, dispatchOutcome: 'unknown' as const, error: 'lost' },
      409,
      'unknown',
    ],
  ])('records a live %s', async (_name, result, status, outcome) => {
    simulateLiveMode();
    send.mockResolvedValue(result);
    expect(await replay()).toBe(status);
    expect(entries).toEqual([
      expect.objectContaining({ ...identified, outcome: 'attempted', mode: 'live' }),
      expect.objectContaining({ ...identified, outcome, mode: 'live' }),
    ]);
  });

  it('records the resolved target adapter', async () => {
    simulateLiveMode();
    await replay();
    expect(entries.at(-1)).toMatchObject({
      outcome: 'accepted',
      targetAdapterId: 'fake-heat-pump',
    });
  });

  it('records that nothing was sent when the ledger fails before the dispatch', async () => {
    simulateLiveMode();
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    vi.spyOn(modules.ledger, 'beginPhysicalCommandReplay').mockRejectedValue(new Error('disk'));
    expect(await replay()).toBe(500);
    expect(send).not.toHaveBeenCalled();
    expect(entries).toEqual([
      expect.objectContaining({
        ...identified,
        outcome: 'rejected_dispatch',
        reason: 'Not sent: command ledger failed',
      }),
    ]);
  });

  it.each<[string, express.RequestHandler, number]>([
    ['sendStatus', (_req, res) => void res.sendStatus(418), 418],
    ['send', (_req, res) => void res.status(418).send('no'), 418],
    ['end', (_req, res) => void res.status(418).end(), 418],
    ['json', (_req, res) => void res.status(418).json({}), 418],
    ['a thrown error', () => Promise.reject(new Error('broken step')), 500],
  ])('records a step that ends the request with %s', async (_name, step, status) => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const { auditCommandRequest } = await import('../middleware/command-audit.js');
    const describeRequest = () => ({ commandType: 'SET_HEAT_PUMP_POWER', value: 1 });
    const app = express().post('/', auditCommandRequest(describeRequest), step);
    expect((await supertest(app).post('/')).status).toBe(status);
    expect(entries).toEqual([
      expect.objectContaining({ outcome: 'rejected_validation', reason: `HTTP ${status}` }),
    ]);
  });

  it('records the dispatch even when the ledger rejects the result', async () => {
    simulateLiveMode();
    ledgerRejects();
    expect(await replay()).toBe(503);
    expect(send).toHaveBeenCalledTimes(1);
    expect(entries.map(({ outcome }) => outcome)).toEqual(['attempted', 'accepted']);
  });

  it('records a mock command', async () => {
    expect(await replay()).toBe(200);
    expect(entries).toEqual([
      expect.objectContaining({ ...identified, outcome: 'accepted', mode: 'mock' }),
    ]);
  });

  it('records a missing scope and read-only mode', async () => {
    expect(await replay({ scope: 'read' })).toBe(403);
    vi.stubEnv('READ_ONLY_MODE', 'true');
    expect(await replay()).toBe(403);
    expect(entries).toEqual([
      expect.objectContaining({ ...identified, outcome: 'rejected_scope', scope: 'read' }),
      expect.objectContaining({ ...identified, outcome: 'rejected_readonly' }),
    ]);
  });

  it('records invalid requests without trusting their content', async () => {
    expect(await replay({ body: { type: 'x'.repeat(5_000), envelope: { commandId: {} } } })).toBe(
      400,
    );
    expect(await replay({ body: { payload: {} } })).toBe(400);
    expect(await replay({ header: 'another-key' })).toBe(400);
    expect(entries.map(({ outcome }) => outcome)).toEqual(Array(3).fill('rejected_validation'));
    expect(entries[0]).toMatchObject({ commandType: 'unknown' });
    expect(entries[0]?.commandId).toBeUndefined();
    expect(entries[1]).toMatchObject({ value: null });
  });

  it.each([
    ['the idempotency cache', KEY],
    ['the command ledger', undefined],
  ])('marks a repeat answered by %s as duplicate, not as a second run', async (_name, header) => {
    simulateLiveMode();
    // A client repeats the stored command unchanged, including its timestamps.
    const createdAt = Date.now();
    const envelope = {
      commandId: COMMAND_ID,
      idempotencyKey: KEY,
      createdAt,
      expiresAt: createdAt + 300_000,
    };
    await replay({ header, body: { envelope } });
    await replay({ header, body: { envelope } });
    expect(send).toHaveBeenCalledTimes(1);
    expect(entries.map(({ outcome }) => outcome)).toEqual(['attempted', 'accepted', 'duplicate']);
  });
});

describe('idempotency key audit', () => {
  it('does not call a key conflict or an invalid key a repeat', async () => {
    const token = await modules.jwt.signToken({ sub: 'operator-1', scope: 'readwrite' }, '1h');
    const app = express().use(express.json()).use(modules.modbus.createModbusRoutes());
    const write = (value: number, key: string) =>
      supertest(app)
        .post('/api/modbus/write')
        .set('Authorization', `Bearer ${token}`)
        .set('X-Idempotency-Key', key)
        .send({ register: 'WChaMax', value });

    const statuses = [];
    for (const [value, key] of [
      [1, 'k'],
      [1, 'k'],
      [2, 'k'],
      [1, 'k'.repeat(129)],
    ] as const) {
      statuses.push((await write(value, key)).status);
    }
    expect(statuses).toEqual([200, 200, 409, 400]);
    expect(entries.map(({ outcome }) => outcome)).toEqual([
      'accepted',
      'duplicate',
      'rejected_validation',
      'rejected_validation',
    ]);
  });
});

describe('idempotency store failure', () => {
  it('is recorded as not dispatched, not as an invalid request', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    vi.spyOn(modules.cache, 'claimHttpIdempotency').mockRejectedValue(new Error('store down'));
    const token = await modules.jwt.signToken({ sub: 'operator-1', scope: 'readwrite' }, '1h');
    const app = express().use(express.json()).use(modules.modbus.createModbusRoutes());
    const response = await supertest(app)
      .post('/api/modbus/write')
      .set('Authorization', `Bearer ${token}`)
      .set('X-Idempotency-Key', 'k')
      .send({ register: 'WChaMax', value: 1 });
    expect(response.status).toBe(500);
    expect(entries.map(({ outcome }) => outcome)).toEqual(['rejected_dispatch']);
  });
});

describe('Modbus write audit', () => {
  async function write(body: object, scope: 'read' | 'readwrite' = 'readwrite'): Promise<number> {
    const token = await modules.jwt.signToken({ sub: 'operator-3', scope }, '1h');
    const app = express().use(express.json()).use(modules.modbus.createModbusRoutes());
    const request = supertest(app).post('/api/modbus/write');
    return (await request.set('Authorization', `Bearer ${token}`).send(body)).status;
  }

  it('records every authenticated write once', async () => {
    const valid = { register: 'WChaMax', value: 3000 };
    expect(await write(valid)).toBe(200);
    expect(await write(valid, 'read')).toBe(403);
    expect(await write({ register: 'WChaMax', value: 99_000 })).toBe(400);
    expect(await write({ register: 'nope', value: 1 })).toBe(400);
    vi.stubEnv('READ_ONLY_MODE', 'true');
    expect(await write(valid)).toBe(403);
    vi.stubEnv('READ_ONLY_MODE', 'false');
    simulateLiveMode();
    expect(await write(valid)).toBe(501);

    const commandType = 'MODBUS_WRITE:WChaMax';
    expect(entries).toEqual([
      expect.objectContaining({
        clientId: 'operator-3',
        commandType,
        value: 3000,
        outcome: 'accepted',
      }),
      expect.objectContaining({
        commandType,
        value: 3000,
        outcome: 'rejected_scope',
        scope: 'read',
      }),
      expect.objectContaining({ commandType, value: 99_000, outcome: 'rejected_validation' }),
      expect.objectContaining({ commandType: 'MODBUS_WRITE', value: null }),
      expect.objectContaining({ commandType, value: 3000, outcome: 'rejected_readonly' }),
      expect.objectContaining({ commandType, outcome: 'rejected_validation', mode: 'live' }),
    ]);
  });
});

describe('WebSocket audit', () => {
  const socket = { send: vi.fn(), readyState: 1 } as unknown as WebSocket;
  const auth = new WeakMap([[socket, { clientId: 'operator-2', scope: 'readwrite' as const }]]);
  const run = () =>
    modules.ws.handleWsCommand(
      socket,
      { type: 'SET_HEAT_PUMP_POWER', value: 1500, idempotencyKey: KEY },
      new WeakMap(),
      auth as never,
      { clients: new Set() } as unknown as WebSocketServer,
    );

  it('records an unknown result as unknown and its repeat as duplicate', async () => {
    simulateLiveMode();
    send.mockResolvedValue({ handled: true, success: false, dispatchOutcome: 'unknown' });
    await run();
    await run();
    expect(send).toHaveBeenCalledTimes(1);
    expect(entries).toEqual([
      expect.objectContaining({ outcome: 'attempted', idempotencyKey: KEY, commandId: KEY }),
      expect.objectContaining({ outcome: 'unknown', idempotencyKey: KEY, commandId: KEY }),
      expect.objectContaining({ outcome: 'duplicate', idempotencyKey: KEY, commandId: KEY }),
    ]);
  });

  it.each([
    ['can', false],
    ['cannot', true],
  ])('never repeats a dispatch whose result was lost and %s be marked', async (_name, down) => {
    simulateLiveMode();
    vi.spyOn(modules.ledger, 'completePhysicalCommandReplay').mockRejectedValue(new Error('disk'));
    if (down) {
      vi.spyOn(modules.ledger, 'markPhysicalCommandUnknown').mockRejectedValue(new Error('disk'));
    }
    await expect(run()).resolves.toBeUndefined();
    expect(send).toHaveBeenCalledTimes(1);
    expect(socket.send).toHaveBeenLastCalledWith(expect.stringContaining('"outcome":"unknown"'));
    expect(entries.map(({ outcome }) => outcome)).toEqual(['attempted', 'accepted']);

    // Still blocked long after an ordinary entry has expired.
    const later = Date.now() + 23 * 60 * 60_000;
    vi.spyOn(Date, 'now').mockReturnValue(later);
    await run();
    expect(send).toHaveBeenCalledTimes(1);
    expect(entries.at(-1)).toMatchObject({ outcome: 'duplicate' });
  });

  it('sends nothing, records and answers when the ledger fails', async () => {
    simulateLiveMode();
    vi.spyOn(modules.ledger, 'beginPhysicalCommandReplay').mockRejectedValue(new Error('disk'));
    await expect(run()).resolves.toBeUndefined();
    expect(send).not.toHaveBeenCalled();
    expect(socket.send).toHaveBeenLastCalledWith(expect.stringContaining('Command not sent'));
    expect(entries).toEqual([
      expect.objectContaining({
        outcome: 'rejected_dispatch',
        reason: 'Not sent: command ledger failed',
        idempotencyKey: KEY,
      }),
    ]);
  });

  it('records a repeat of a finished command as duplicate', async () => {
    simulateLiveMode();
    await run();
    await run();
    expect(send).toHaveBeenCalledTimes(1);
    expect(entries.map(({ outcome }) => outcome)).toEqual(['attempted', 'accepted', 'duplicate']);
  });

  it('records the dispatch even when the ledger rejects the result', async () => {
    simulateLiveMode();
    send.mockResolvedValue({ handled: true, success: false, error: 'refused' });
    ledgerRejects();
    await run();
    expect(entries.map(({ outcome }) => outcome)).toEqual(['attempted', 'rejected_dispatch']);
  });
});

describe('dispatch entry point', () => {
  it('is used only by the module that also writes the audit entry', () => {
    const users = readdirSync(SRC_DIR, { recursive: true, encoding: 'utf8' })
      .filter((file) => file.endsWith('.ts') && !file.endsWith('.test.ts'))
      .filter((file) =>
        readFileSync(join(SRC_DIR, file), 'utf8').includes('dispatchProtocolCommand'),
      )
      .map((file) => relative(SRC_DIR, join(SRC_DIR, file)))
      .sort();
    expect(users).toEqual([
      'protocols/ProtocolCommandRouter.ts',
      'services/audited-command-dispatch.ts',
    ]);
  });
});
