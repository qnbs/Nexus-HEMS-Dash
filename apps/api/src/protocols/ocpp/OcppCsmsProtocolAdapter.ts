/**
 * OcppCsmsProtocolAdapter — Backend OCPP 2.1 CSMS WebSocket gateway.
 *
 * Listens for charge-point (EVSE) WebSocket connections and responds as a
 * minimal Central System (BootNotification, Heartbeat, Authorize). Maps
 * MeterValues / TransactionEvent telemetry to role-tagged UnifiedEnergyDatapoint
 * values for the EventBus.
 *
 * Env (SP0 opt-in — FUP-OCPP-01):
 *   OCPP_CSMS_ENABLE_SP0=true    — required with OCPP_CSMS_PORT to bind plain WS
 *   OCPP_CSMS_PORT=9000          — listen port (default path /ocpp)
 *   OCPP_CSMS_HOST=0.0.0.0       — bind address (default 0.0.0.0)
 *   OCPP_CSMS_PATH=/ocpp         — WebSocket HTTP upgrade path
 *   OCPP_CSMS_MAX_SESSIONS=32    — concurrent charge-point connections cap
 *   OCPP_CSMS_PING_INTERVAL_SEC=30 — WebSocket ping interval (5–300)
 *
 * Security: SP0 (plain WS) only in this pass; SP3 mTLS tracked as HIGH-12.
 */

import { randomInt } from 'node:crypto';
import EventEmitter from 'node:events';
import { appendFileSync, mkdirSync } from 'node:fs';
import { createServer, type IncomingMessage, type Server, STATUS_CODES } from 'node:http';
import type { WSCommandType } from '@nexus-hems/shared-types';
import {
  type AdapterHealth,
  energyDatapointSchema,
  type IProtocolAdapter,
  type MetricType,
  type ProtocolType,
  type UnifiedEnergyDatapoint,
} from '@nexus-hems/shared-types';
import { type RawData, WebSocket, WebSocketServer } from 'ws';
import { z } from 'zod';
import {
  idTokenInfoStatus,
  resolveInboundOcppAuthorize,
} from '../../config/ocpp-authorize-policy.js';
import {
  OCPP_MAX_WS_MESSAGE_BYTES,
  resolveOcppStationAdmission,
} from '../../config/ocpp-csms-admission.js';
import {
  normalizeOcppCsmsTimerMs,
  OCPP_CSMS_DEFAULT_PING_INTERVAL_MS,
  OCPP_CSMS_DEFAULT_PROBE_TIMEOUT_MS,
  resolveOcppCsmsPingIntervalMs,
} from '../../config/ocpp-csms-liveness.js';
import {
  isOcppCsmsSp0Enabled,
  normalizeOcppCsmsMaxSessions,
  OCPP_CSMS_DEFAULT_MAX_SESSIONS,
  resolveOcppCsmsMaxSessions,
} from '../../config/ocpp-csms-sp0-enable.js';
import { recordAdapterDlq, recordAdapterError } from '../../middleware/adapter-metrics.js';
import { API_RUNTIME_DIR, DEAD_LETTER_QUEUE_PATH } from '../../runtime-paths.js';
import type {
  IProtocolCommandHandler,
  ProtocolCommandRequest,
  ProtocolCommandResult,
} from '../protocol-command.js';
import {
  EvCurrentValueSchema,
  EvDischargeValueSchema,
  EvPowerValueSchema,
  OcppGridLimitWattsSchema,
  SET_EV_CURRENT_ERROR,
  SET_EV_POWER_ERROR,
} from '../protocol-command.js';
import { OcppLivenessProbe } from './ocpp-liveness-probe.js';

/** SOC guardrail — blocks V2G discharge below this threshold (ISO 15118-20 §9.8). */
const V2G_MIN_SOC_PERCENT = 15;
/** Default mains voltage when no Voltage meter value is available (EU single-phase). */
const DEFAULT_MAINS_VOLTAGE_V = 230;
/** Plausible EVSE mains voltage range (single/three-phase). */
const MIN_MAINS_VOLTAGE_V = 100;
const MAX_MAINS_VOLTAGE_V = 500;
/** Valid SoC percent range from MeterValues telemetry. */
const MAX_SOC_PERCENT = 100;

const OCPP_CALL = 2;
const OCPP_CALLRESULT = 3;
const OCPP_CALLERROR = 4;

const HEARTBEAT_INTERVAL_S = 300;
const OUTBOUND_TIMEOUT_MS = 10_000;
/** Force-terminate peers that never finish the WS closing handshake after admission reject. */
const ADMISSION_CLOSE_TERMINATE_MS = 5_000;
/** Upper bound for graceful CSMS shutdown before `terminate()` on stragglers. */
const DISCONNECT_CLOSE_TIMEOUT_MS = 5_000;
/** After forced `terminate()`, the listener must report closed within this time. */
const DISCONNECT_SERVER_DRAIN_MS = 1_000;
const MAX_DLQ_LINES = 10_000;
/** Calls held back per connection while its identity is being checked. */
const MAX_QUEUED_CALLS = 32;

/** Resolves to false when `promise` has not settled within `budgetMs`. */
async function settlesWithin(promise: Promise<void>, budgetMs: number): Promise<boolean> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const expired = new Promise<false>((resolve) => {
    timer = setTimeout(() => resolve(false), budgetMs);
  });
  try {
    return await Promise.race([promise.then(() => true), expired]);
  } finally {
    clearTimeout(timer);
  }
}

function closeWithBoundedTeardown(ws: WebSocket, code: number, reason: string): void {
  const timer = setTimeout(() => {
    if (ws.readyState !== WebSocket.CLOSED) {
      ws.terminate();
    }
  }, ADMISSION_CLOSE_TERMINATE_MS);
  ws.once('close', () => clearTimeout(timer));
  ws.close(code, reason);
}
let dlqLineCount = 0;

/** `unknown`: the call may have reached the station, but no answer arrived. */
type OutboundOutcome = 'accepted' | 'rejected' | 'unknown';

interface OutboundPending {
  ws: WebSocket;
  resolve: (outcome: OutboundOutcome) => void;
  timer: ReturnType<typeof setTimeout>;
}

type OcppInboundMessage =
  | [typeof OCPP_CALL, string, string, Record<string, unknown>]
  | [typeof OCPP_CALLRESULT, string, Record<string, unknown>?]
  | [typeof OCPP_CALLERROR, string, string, string, Record<string, unknown>?];

const OcppCallResultSchema = z.tuple([
  z.literal(OCPP_CALLRESULT),
  z.string(),
  z.record(z.string(), z.unknown()).optional(),
]);

const OcppCallErrorSchema = z.tuple([
  z.literal(OCPP_CALLERROR),
  z.string(),
  z.string(),
  z.string(),
  z.record(z.string(), z.unknown()).optional(),
]);

const OcppCallSchema = z.tuple([
  z.literal(OCPP_CALL),
  z.string(),
  z.string(),
  z.record(z.string(), z.unknown()),
]);

const OcppInboundMessageSchema = z.union([
  OcppCallResultSchema,
  OcppCallErrorSchema,
  OcppCallSchema,
]);

const CallResultPayloadSchema = z
  .object({
    status: z.string().optional(),
  })
  .passthrough();

const TransactionInfoSchema = z.object({
  transactionId: z.string().min(1).optional(),
});

const OcppSampledValueSchema = z.object({
  value: z.union([z.number(), z.string()]),
  measurand: z.string().optional(),
  unit: z.string().optional(),
});

const OcppMeterValueEntrySchema = z.object({
  sampledValue: z.array(OcppSampledValueSchema),
});

const OcppMeterValueSchema = z.array(OcppMeterValueEntrySchema);

const ChargingStationSchema = z.object({
  serialNumber: z.string().min(1).optional(),
});

interface ChargePointSession {
  chargePointId: string;
  /** Identity from the connection URL; undefined when the station used the bare endpoint path. */
  urlIdentity: string | undefined;
  lastPowerW: number;
  lastEnergyKWh: number;
  lastSocPercent: number | undefined;
  lastVoltageV: number;
  /** Set by any inbound frame, cleared by each heartbeat round. */
  alive: boolean;
  transactionId: string | undefined;
}

export interface OcppCsmsProtocolAdapterConfig {
  id: string;
  host?: string;
  port: number;
  path?: string;
  maxSessions?: number;
  pingIntervalMs?: number;
  livenessProbeTimeoutMs?: number;
}

interface DLQEntry {
  ts: number;
  source: string;
  rawPayload: string;
  error: string;
  protocol: ProtocolType;
}

const OCPP_EV_COMMANDS = new Set<WSCommandType>([
  'SET_EV_POWER',
  'SET_EV_CURRENT',
  'START_CHARGING',
  'STOP_CHARGING',
  'SET_V2X_DISCHARGE',
  'SET_GRID_LIMIT',
]);

export class OcppCsmsProtocolAdapter implements IProtocolAdapter, IProtocolCommandHandler {
  readonly id: string;
  readonly protocol: ProtocolType = 'ocpp';

  private readonly config: Required<
    Pick<OcppCsmsProtocolAdapterConfig, 'host' | 'path' | 'maxSessions'>
  > &
    OcppCsmsProtocolAdapterConfig;
  private readonly pingIntervalMs: number;
  private readonly liveness: OcppLivenessProbe;
  private wss: WebSocketServer | null = null;
  private server: Server | null = null;
  private connecting: Promise<void> | undefined;
  /** Settles when the listener reports closed; kept so a repeated disconnect() waits for it too. */
  private serverClosed: Promise<void> | undefined;
  private heartbeatTimer: ReturnType<typeof setInterval> | undefined;
  private listening = false;
  private lastSuccessMs: number | undefined;
  private consecutiveErrors = 0;
  private readonly sessions = new Map<WebSocket, ChargePointSession>();
  /** Calls received while the connection's identity claim is still being decided. */
  private readonly heldCalls = new Map<WebSocket, OcppInboundMessage[]>();
  private readonly emitter = new EventEmitter();
  private readonly outboundPending = new Map<string, OutboundPending>();
  private outboundMessageId = 0;
  /** Random start, so ids do not repeat after a restart while a station still remembers them. */
  private remoteStartIdCounter = randomInt(0x7fff_ffff);

  constructor(config: OcppCsmsProtocolAdapterConfig) {
    this.config = {
      ...config,
      host: config.host ?? '0.0.0.0',
      path: config.path ?? '/ocpp',
      maxSessions:
        config.maxSessions === undefined
          ? OCPP_CSMS_DEFAULT_MAX_SESSIONS
          : normalizeOcppCsmsMaxSessions(config.maxSessions, OCPP_CSMS_DEFAULT_MAX_SESSIONS),
    };
    this.id = config.id;
    this.pingIntervalMs = normalizeOcppCsmsTimerMs(
      config.pingIntervalMs,
      OCPP_CSMS_DEFAULT_PING_INTERVAL_MS,
    );
    this.liveness = new OcppLivenessProbe(
      normalizeOcppCsmsTimerMs(config.livenessProbeTimeoutMs, OCPP_CSMS_DEFAULT_PROBE_TIMEOUT_MS),
    );
  }

  /** Exposed for tests — actual bound port when `port: 0` was requested. */
  getBoundPort(): number | undefined {
    if (!this.wss) return undefined;
    const addr = this.wss.address();
    return addr && typeof addr === 'object' ? addr.port : undefined;
  }

  async connect(): Promise<void> {
    if (this.listening) return;
    if (this.server) throw new Error('OCPP CSMS listener is still shutting down');
    this.connecting ??= this.listen().finally(() => {
      this.connecting = undefined;
    });
    await this.connecting;
  }

  private async listen(): Promise<void> {
    await new Promise<void>((resolve, reject) => {
      // Own HTTP server, so disconnect() can also close peers that never upgraded.
      const server = createServer((_req, res) => {
        res.writeHead(426, { 'Content-Type': 'text/plain' });
        res.end(STATUS_CODES[426]);
      });
      const wss = new WebSocketServer({ server });

      wss.on('error', (err) => {
        if (!this.listening) reject(err);
      });
      wss.on('connection', (ws, req) => this.handleConnection(wss, ws, req));

      server.listen(this.config.port, this.config.host, () => {
        this.wss = wss;
        this.server = server;
        this.listening = true;
        this.consecutiveErrors = 0;
        this.heartbeatTimer = setInterval(() => {
          // Poll I/O first, so answers that arrived during an event-loop stall still count.
          setImmediate(() => this.runHeartbeatRound());
        }, this.pingIntervalMs);
        resolve();
      });
    });
  }

  private handleConnection(wss: WebSocketServer, ws: WebSocket, req: IncomingMessage): void {
    ws.on('error', () => {
      ws.close();
    });

    const pathOnly = (req.url ?? '/').split('?')[0] ?? '/';
    const pathParts = pathOnly.split('/').filter(Boolean);
    const endpointParts = this.config.path.split('/').filter(Boolean);
    const lastPart = pathParts.at(-1);
    const urlIdentity = pathParts.join('/') === endpointParts.join('/') ? undefined : lastPart;
    const chargePointId = lastPart ?? 'unknown-cp';

    if (resolveOcppStationAdmission(chargePointId) === 'rejected') {
      closeWithBoundedTeardown(ws, 1008, 'Charge point not allowlisted');
      return;
    }
    // Count every upgraded socket (including pending/rejected closes), not only admitted sessions.
    // One extra socket may wait at the limit when it could replace a dead connection of its own ID.
    const excess = wss.clients.size - this.config.maxSessions;
    const holder = urlIdentity === undefined ? undefined : this.findIdentityHolder(urlIdentity, ws);
    if (excess > 1 || (excess === 1 && !holder)) {
      closeWithBoundedTeardown(ws, 1013, 'CSMS session limit reached');
      return;
    }

    ws.on('message', (data) => this.receiveFrame(ws, data));
    ws.on('pong', () => {
      const session = this.sessions.get(ws);
      if (session) session.alive = true;
    });
    ws.on('close', () => this.forgetConnection(ws));

    const admit = (replaced?: ChargePointSession): void => {
      this.sessions.set(ws, {
        chargePointId: this.inheritedIdentity(urlIdentity, replaced) ?? chargePointId,
        urlIdentity,
        lastPowerW: 0,
        lastEnergyKWh: 0,
        lastSocPercent: undefined,
        lastVoltageV: DEFAULT_MAINS_VOLTAGE_V,
        alive: true,
        transactionId: undefined,
      });
    };
    // Without an identity in the URL there is nothing to claim before BootNotification.
    if (urlIdentity === undefined) {
      admit();
      return;
    }
    this.claimIdentity(ws, urlIdentity, {
      onClaimed: admit,
      onDuplicate: () => closeWithBoundedTeardown(ws, 1008, 'Duplicate charge point ID'),
    });
  }

  /**
   * OCPP-J 5.4: a reconnecting station should not repeat BootNotification, so the serial number
   * learned on the dead connection with the same URL identity stays valid.
   */
  private inheritedIdentity(
    urlIdentity: string | undefined,
    replaced: ChargePointSession | undefined,
  ): string | undefined {
    if (urlIdentity === undefined || replaced?.urlIdentity !== urlIdentity) return undefined;
    return resolveOcppStationAdmission(replaced.chargePointId) === 'accepted'
      ? replaced.chargePointId
      : undefined;
  }

  private receiveFrame(ws: WebSocket, data: RawData): void {
    const session = this.sessions.get(ws);
    if (session) session.alive = true;
    try {
      const raw = typeof data === 'string' ? data : Buffer.from(data as Buffer).toString('utf8');
      const byteLength =
        typeof data === 'string' ? Buffer.byteLength(data, 'utf8') : (data as Buffer).length;
      if (byteLength > OCPP_MAX_WS_MESSAGE_BYTES) {
        this.forgetConnection(ws);
        closeWithBoundedTeardown(ws, 1009, 'OCPP message too large');
        return;
      }
      const json: unknown = JSON.parse(raw);
      const parsed = OcppInboundMessageSchema.safeParse(json);
      if (!parsed.success) {
        this.recordBadFrame(raw, 'Invalid OCPP message shape');
        return;
      }
      this.acceptMessage(ws, parsed.data as OcppInboundMessage);
    } catch (err) {
      this.recordBadFrame(String(data), err instanceof Error ? err.message : String(err));
    }
  }

  private recordBadFrame(raw: string, error: string): void {
    recordAdapterError(this.id, this.protocol, 'parse');
    writeToDLQ({
      ts: Date.now(),
      source: 'ocpp-csms-ws',
      rawPayload: raw.slice(0, 512),
      error,
      protocol: this.protocol,
    });
    recordAdapterDlq(this.id, this.protocol);
  }

  /** Handles a message now, or holds a call back until the pending identity claim is decided. */
  private acceptMessage(ws: WebSocket, msg: OcppInboundMessage): void {
    const held = this.heldCalls.get(ws);
    if (!held || msg[0] !== OCPP_CALL) {
      this.handleMessage(ws, msg);
      return;
    }
    if (held.length >= MAX_QUEUED_CALLS) {
      this.forgetConnection(ws);
      closeWithBoundedTeardown(ws, 1008, 'Too many calls before admission');
      return;
    }
    held.push(msg);
  }

  /**
   * Gives `identity` to `ws` once no other live connection holds it. A holder that answers a ping
   * keeps it; a silent holder is dropped. `onClaimed` runs in the same synchronous step as the
   * final check, so two concurrent claims can never both succeed.
   */
  private claimIdentity(
    ws: WebSocket,
    identity: string,
    handlers: {
      onClaimed: (replaced: ChargePointSession | undefined) => void;
      onDuplicate: () => void;
    },
  ): void {
    const held: OcppInboundMessage[] = [];
    this.heldCalls.set(ws, held);

    const decide = async (): Promise<void> => {
      let replaced: ChargePointSession | undefined;
      while (ws.readyState === WebSocket.OPEN) {
        const holder = this.findIdentityHolder(identity, ws);
        if (!holder) {
          handlers.onClaimed(replaced);
          return;
        }
        const holderSession = this.sessions.get(holder);
        const result = await this.liveness.check(holder);
        if (result === 'aborted') return;
        if (result === 'alive') {
          handlers.onDuplicate();
          return;
        }
        replaced = holderSession;
        this.dropConnection(holder);
      }
    };

    decide()
      .then(() => {
        if (this.heldCalls.get(ws) !== held) return;
        this.heldCalls.delete(ws);
        // A held BootNotification starts a new claim, which then holds back the calls after it.
        for (const msg of held) this.acceptMessage(ws, msg);
      })
      .catch(() => {
        recordAdapterError(this.id, this.protocol, 'admission');
        this.dropConnection(ws);
      });
  }

  private runHeartbeatRound(): void {
    for (const [ws, session] of [...this.sessions]) {
      if (!session.alive) {
        this.dropConnection(ws);
        continue;
      }
      session.alive = false;
      ws.ping();
    }
  }

  private forgetConnection(ws: WebSocket): void {
    this.sessions.delete(ws);
    this.heldCalls.delete(ws);
    this.abandonOutboundPending(ws);
  }

  /** Ends a connection without a closing handshake, which a dead peer would never answer. */
  private dropConnection(ws: WebSocket): void {
    this.forgetConnection(ws);
    ws.terminate();
  }

  /**
   * Resolves once every socket and the listener are closed. Peers that do not finish the closing
   * handshake are terminated; if the listener still does not close, this rejects.
   */
  async disconnect(): Promise<void> {
    // A listener that is still opening would otherwise come up after this returns.
    await this.connecting?.catch(() => undefined);
    const wss = this.wss;
    const server = this.server;
    if (!wss || !server) return;
    this.listening = false;

    this.emitter.emit('destroy');
    this.emitter.removeAllListeners();

    clearInterval(this.heartbeatTimer);
    this.heartbeatTimer = undefined;
    this.liveness.abortAll();

    // Waits for every TCP connection, including those upgraded to WebSocket.
    this.serverClosed ??= new Promise<void>((resolve) => {
      server.close(() => resolve());
    });
    const closed = this.serverClosed;
    wss.close();
    for (const ws of [...wss.clients]) {
      this.forgetConnection(ws);
      ws.close(1000, 'csms shutdown');
    }
    // Upgraded sockets are not affected: this ends idle and half-finished HTTP connections.
    server.closeAllConnections();

    let released = await settlesWithin(closed, DISCONNECT_CLOSE_TIMEOUT_MS);
    if (!released) {
      for (const ws of [...wss.clients]) ws.terminate();
      released = await settlesWithin(closed, DISCONNECT_SERVER_DRAIN_MS);
    }

    if (!released) {
      recordAdapterError(this.id, this.protocol, 'shutdown');
      throw new Error('OCPP CSMS listener did not close within the shutdown limit');
    }
    this.wss = null;
    this.server = null;
    this.serverClosed = undefined;
  }

  async healthCheck(): Promise<AdapterHealth> {
    const sessionCount = this.sessions.size;
    return {
      status: this.listening
        ? sessionCount > 0 && this.consecutiveErrors === 0
          ? 'healthy'
          : sessionCount > 0
            ? 'degraded'
            : 'healthy'
        : 'offline',
      lastSuccessMs: this.lastSuccessMs,
      errorMessage: this.listening
        ? sessionCount === 0
          ? 'CSMS listening — no charge points connected'
          : this.consecutiveErrors > 0
            ? `${this.consecutiveErrors} consecutive parse errors`
            : undefined
        : 'CSMS gateway not listening',
      consecutiveErrors: this.consecutiveErrors,
    };
  }

  async *getDataStream(): AsyncGenerator<UnifiedEnergyDatapoint> {
    const queue: Array<UnifiedEnergyDatapoint | null> = [];
    let notify: (() => void) | null = null;

    const onData = (dp: UnifiedEnergyDatapoint): void => {
      queue.push(dp);
      notify?.();
      notify = null;
    };
    const onDestroy = (): void => {
      queue.push(null);
      notify?.();
      notify = null;
    };

    this.emitter.on('data', onData);
    this.emitter.once('destroy', onDestroy);

    try {
      while (true) {
        if (queue.length === 0) {
          await new Promise<void>((r) => {
            notify = r;
          });
        }
        const item = queue.shift();
        if (item === null || item === undefined) break;
        yield item;
      }
    } finally {
      this.emitter.off('data', onData);
      this.emitter.off('destroy', onDestroy);
    }
  }

  private handleMessage(ws: WebSocket, msg: OcppInboundMessage): void {
    if (msg[0] === OCPP_CALLRESULT) {
      const messageId = msg[1];
      const pending = this.outboundPending.get(messageId);
      if (!pending || pending.ws !== ws) return;
      const payload = CallResultPayloadSchema.safeParse(msg[2] ?? {});
      const accepted = payload.success && payload.data.status === 'Accepted';
      this.resolveOutboundPending(ws, messageId, accepted ? 'accepted' : 'rejected');
      return;
    }
    if (msg[0] === OCPP_CALLERROR) {
      const messageId = msg[1];
      if (typeof messageId === 'string') {
        const pending = this.outboundPending.get(messageId);
        if (pending && pending.ws === ws) {
          this.resolveOutboundPending(ws, messageId, 'rejected');
        }
      }
      return;
    }
    if (msg[0] !== OCPP_CALL) return;

    const [, messageId, action, payload] = msg;
    const session = this.sessions.get(ws);
    if (!session) return;

    switch (action) {
      case 'BootNotification': {
        const station = ChargingStationSchema.safeParse(payload.chargingStation);
        const candidateId =
          station.success && station.data.serialNumber
            ? station.data.serialNumber
            : session.chargePointId;
        if (resolveOcppStationAdmission(candidateId) === 'rejected') {
          this.sendCallResult(ws, messageId, {
            currentTime: new Date().toISOString(),
            interval: HEARTBEAT_INTERVAL_S,
            status: 'Rejected',
          });
          this.forgetConnection(ws);
          closeWithBoundedTeardown(ws, 1008, 'Charge point not allowlisted');
          break;
        }
        const reply = (status: 'Accepted' | 'Rejected'): void =>
          this.sendCallResult(ws, messageId, {
            currentTime: new Date().toISOString(),
            interval: HEARTBEAT_INTERVAL_S,
            status,
          });
        this.claimIdentity(ws, candidateId, {
          onClaimed: () => {
            session.chargePointId = candidateId;
            reply('Accepted');
          },
          onDuplicate: () => {
            reply('Rejected');
            this.forgetConnection(ws);
            closeWithBoundedTeardown(ws, 1008, 'Duplicate charge point ID');
          },
        });
        break;
      }
      case 'Heartbeat':
        this.sendCallResult(ws, messageId, { currentTime: new Date().toISOString() });
        break;
      case 'Authorize': {
        const decision = resolveInboundOcppAuthorize(payload);
        this.sendCallResult(ws, messageId, {
          idTokenInfo: { status: idTokenInfoStatus(decision) },
        });
        break;
      }
      case 'StatusNotification':
        this.sendCallResult(ws, messageId, {});
        break;
      case 'MeterValues':
        this.ingestMeterPayload(session, payload);
        this.sendCallResult(ws, messageId, {});
        break;
      case 'TransactionEvent':
        this.ingestTransactionPayload(session, payload);
        this.sendCallResult(ws, messageId, {});
        break;
      default:
        this.sendCallError(ws, messageId, 'NotImplemented', `Action ${action} not supported`);
    }
  }

  private ingestMeterPayload(session: ChargePointSession, payload: Record<string, unknown>): void {
    if (payload.meterValue === undefined) return;
    this.applySampledValues(session, payload.meterValue);
  }

  private ingestTransactionPayload(
    session: ChargePointSession,
    payload: Record<string, unknown>,
  ): void {
    const transactionInfo = TransactionInfoSchema.safeParse(payload.transactionInfo);
    if (transactionInfo.success && transactionInfo.data.transactionId) {
      session.transactionId = transactionInfo.data.transactionId;
    }

    if (payload.meterValue !== undefined) {
      this.applySampledValues(session, payload.meterValue);
    }
    if (payload.eventType === 'Ended') {
      session.transactionId = undefined;
      session.lastPowerW = 0;
      this.emitMetric(session, 'POWER_W', 0);
    }
  }

  supportsCommand(type: WSCommandType): boolean {
    return OCPP_EV_COMMANDS.has(type);
  }

  async sendCommand(command: ProtocolCommandRequest): Promise<ProtocolCommandResult> {
    if (!this.supportsCommand(command.type)) {
      return { handled: false, success: false };
    }

    const active = this.pickActiveSession(command.chargePointId);
    if (active.kind === 'none') {
      return {
        handled: true,
        success: false,
        adapterId: this.id,
        error: 'No charge point connected',
      };
    }
    if (active.kind === 'not_found') {
      return {
        handled: true,
        success: false,
        adapterId: this.id,
        error: `Charge point not found: ${active.chargePointId}`,
      };
    }
    if (active.kind === 'ambiguous') {
      return {
        handled: true,
        success: false,
        adapterId: this.id,
        error: 'Multiple charge points connected',
      };
    }

    const { ws, session } = active;
    let outcome: OutboundOutcome;

    switch (command.type) {
      case 'SET_EV_POWER': {
        const power = EvPowerValueSchema.safeParse(command.value);
        if (!power.success) {
          return {
            handled: true,
            success: false,
            adapterId: this.id,
            error: SET_EV_POWER_ERROR,
          };
        }
        outcome = await this.sendSetChargingProfileW(ws, power.data);
        break;
      }
      case 'SET_EV_CURRENT': {
        const current = EvCurrentValueSchema.safeParse(command.value);
        if (!current.success) {
          return {
            handled: true,
            success: false,
            adapterId: this.id,
            error: SET_EV_CURRENT_ERROR,
          };
        }
        outcome = await this.sendSetChargingProfileA(ws, current.data);
        break;
      }
      case 'START_CHARGING':
        outcome = await this.sendRequestStartTransaction(ws);
        break;
      case 'STOP_CHARGING':
        if (!session.transactionId) {
          return {
            handled: true,
            success: false,
            adapterId: this.id,
            error: 'No active transaction to stop',
          };
        }
        outcome = await this.sendRequestStopTransaction(ws, session.transactionId);
        break;
      case 'SET_V2X_DISCHARGE': {
        const discharge = EvDischargeValueSchema.safeParse(command.value);
        if (!discharge.success) {
          return {
            handled: true,
            success: false,
            adapterId: this.id,
            error: 'SET_V2X_DISCHARGE requires a finite wattage between 0 and 25000',
          };
        }
        if (
          !(session.lastSocPercent !== undefined && session.lastSocPercent >= V2G_MIN_SOC_PERCENT)
        ) {
          return {
            handled: true,
            success: false,
            adapterId: this.id,
            error: `V2G blocked: EV SOC below minimum ${V2G_MIN_SOC_PERCENT}%`,
          };
        }
        if (!session.transactionId) {
          return {
            handled: true,
            success: false,
            adapterId: this.id,
            error: 'No active transaction for V2G discharge',
          };
        }
        outcome = await this.sendV2XDischarge(ws, session, discharge.data);
        break;
      }
      case 'SET_GRID_LIMIT': {
        const limitW = OcppGridLimitWattsSchema.safeParse(command.value);
        if (!limitW.success) {
          return { handled: false, success: false };
        }
        outcome = await this.sendGridCurtailment(ws, limitW.data);
        break;
      }
      default:
        return { handled: false, success: false };
    }

    if (outcome === 'accepted') return { handled: true, success: true, adapterId: this.id };
    if (outcome === 'unknown') {
      return {
        handled: true,
        success: false,
        adapterId: this.id,
        error:
          'Charge point did not confirm the OCPP command: outcome unknown, do not retry blindly',
        dispatchOutcome: 'unknown',
      };
    }
    return {
      handled: true,
      success: false,
      adapterId: this.id,
      error: 'Charge point rejected the OCPP command',
    };
  }

  private pickActiveSession(
    chargePointId?: string,
  ):
    | { kind: 'single'; ws: WebSocket; session: ChargePointSession }
    | { kind: 'none' }
    | { kind: 'not_found'; chargePointId: string }
    | { kind: 'ambiguous' } {
    const open: Array<{ ws: WebSocket; session: ChargePointSession }> = [];
    for (const [ws, session] of this.sessions) {
      if (ws.readyState === WebSocket.OPEN) {
        open.push({ ws, session });
      }
    }
    if (open.length === 0) return { kind: 'none' };

    if (chargePointId) {
      const matches = open.filter((entry) => entry.session.chargePointId === chargePointId);
      if (matches.length === 0) return { kind: 'not_found', chargePointId };
      if (matches.length > 1) return { kind: 'ambiguous' };
      return { kind: 'single', ws: matches[0]!.ws, session: matches[0]!.session };
    }

    if (open.length > 1) return { kind: 'ambiguous' };
    return { kind: 'single', ws: open[0]!.ws, session: open[0]!.session };
  }

  private resolveOutboundPending(ws: WebSocket, messageId: string, outcome: OutboundOutcome): void {
    const pending = this.outboundPending.get(messageId);
    if (!pending || pending.ws !== ws) return;
    clearTimeout(pending.timer);
    this.outboundPending.delete(messageId);
    pending.resolve(outcome);
  }

  /** The station may have executed these calls, so they are neither successful nor failed. */
  private abandonOutboundPending(ws: WebSocket): void {
    for (const [messageId, pending] of [...this.outboundPending.entries()]) {
      if (pending.ws !== ws) continue;
      clearTimeout(pending.timer);
      this.outboundPending.delete(messageId);
      pending.resolve('unknown');
    }
  }

  private sendOutboundCall(
    ws: WebSocket,
    action: string,
    payload: Record<string, unknown>,
  ): Promise<OutboundOutcome> {
    if (ws.readyState !== WebSocket.OPEN) return Promise.resolve('rejected');
    const messageId = `csms-${++this.outboundMessageId}`;

    return new Promise<OutboundOutcome>((resolve) => {
      const timer = setTimeout(() => {
        this.outboundPending.delete(messageId);
        resolve('unknown');
      }, OUTBOUND_TIMEOUT_MS);

      this.outboundPending.set(messageId, {
        ws,
        resolve,
        timer,
      });

      try {
        ws.send(JSON.stringify([OCPP_CALL, messageId, action, payload]));
      } catch {
        this.resolveOutboundPending(ws, messageId, 'rejected');
      }
    });
  }

  private sendSetChargingProfileA(ws: WebSocket, maxCurrentA: number): Promise<OutboundOutcome> {
    return this.sendSetChargingProfile(ws, 1, 1, 0, 'TxDefaultProfile', {
      chargingRateUnit: 'A',
      chargingSchedulePeriod: [{ startPeriod: 0, limit: maxCurrentA }],
    });
  }

  private sendSetChargingProfileW(ws: WebSocket, powerW: number): Promise<OutboundOutcome> {
    return this.sendSetChargingProfile(ws, 1, 1, 0, 'TxDefaultProfile', {
      chargingRateUnit: 'W',
      chargingSchedulePeriod: [{ startPeriod: 0, limit: powerW }],
    });
  }

  /** V2X discharge via negative TxProfile amp limit (vehicle-to-grid). */
  private sendV2XDischarge(
    ws: WebSocket,
    session: ChargePointSession,
    dischargePowerW: number,
  ): Promise<OutboundOutcome> {
    const negativeA = -Math.round(dischargePowerW / session.lastVoltageV);
    return this.sendSetChargingProfile(
      ws,
      1,
      2,
      1,
      'TxProfile',
      {
        chargingRateUnit: 'A',
        chargingSchedulePeriod: [{ startPeriod: 0, limit: negativeA }],
      },
      { transactionId: session.transactionId },
    );
  }

  /** §14a EnWG grid limit via ChargingStationMaxProfile in watts (OCPP 2.1 B12). */
  private sendGridCurtailment(ws: WebSocket, maxPowerW: number): Promise<OutboundOutcome> {
    return this.sendSetChargingProfile(ws, 0, 100, 10, 'ChargingStationMaxProfile', {
      chargingRateUnit: 'W',
      chargingSchedulePeriod: [{ startPeriod: 0, limit: maxPowerW }],
    });
  }

  private sendSetChargingProfile(
    ws: WebSocket,
    evseId: number,
    id: number,
    stackLevel: number,
    purpose: string,
    schedule: Record<string, unknown>,
    profileExtra?: Record<string, unknown>,
  ): Promise<OutboundOutcome> {
    return this.sendOutboundCall(ws, 'SetChargingProfile', {
      evseId,
      chargingProfile: {
        id,
        stackLevel,
        chargingProfilePurpose: purpose,
        chargingProfileKind: 'Absolute',
        chargingSchedule: [{ id, ...schedule }],
        ...profileExtra,
      },
    });
  }

  private findIdentityHolder(identity: string, excludeWs: WebSocket): WebSocket | undefined {
    for (const [ws, session] of this.sessions) {
      if (ws === excludeWs || ws.readyState !== WebSocket.OPEN) continue;
      if (session.chargePointId === identity || session.urlIdentity === identity) return ws;
    }
    return undefined;
  }

  private nextRemoteStartId(): number {
    this.remoteStartIdCounter =
      this.remoteStartIdCounter >= 0x7fff_ffff ? 1 : this.remoteStartIdCounter + 1;
    return this.remoteStartIdCounter;
  }

  private sendRequestStartTransaction(ws: WebSocket): Promise<OutboundOutcome> {
    return this.sendOutboundCall(ws, 'RequestStartTransaction', {
      evseId: 1,
      remoteStartId: this.nextRemoteStartId(),
      idToken: {
        idToken: 'nexus-hems',
        type: 'Central',
      },
    });
  }

  private sendRequestStopTransaction(
    ws: WebSocket,
    transactionId: string,
  ): Promise<OutboundOutcome> {
    return this.sendOutboundCall(ws, 'RequestStopTransaction', { transactionId });
  }

  private applySampledValues(session: ChargePointSession, meterValue: unknown): void {
    const parsed = OcppMeterValueSchema.safeParse(meterValue);
    if (!parsed.success) return;

    for (const mv of parsed.data) {
      for (const sv of mv.sampledValue) {
        const value = Number(sv.value);
        if (!Number.isFinite(value)) continue;

        switch (sv.measurand) {
          case 'Power.Active.Import':
            session.lastPowerW = value;
            this.emitMetric(session, 'POWER_W', value);
            break;
          case 'Energy.Active.Import.Register': {
            const kwh = sv.unit === 'Wh' ? value / 1000 : value;
            session.lastEnergyKWh = kwh;
            this.emitMetric(session, 'ENERGY_KWH', kwh);
            break;
          }
          case 'SoC':
            if (value >= 0 && value <= MAX_SOC_PERCENT) {
              session.lastSocPercent = value;
              this.emitMetric(session, 'SOC_PERCENT', value);
            }
            break;
          case 'Voltage':
            if (value >= MIN_MAINS_VOLTAGE_V && value <= MAX_MAINS_VOLTAGE_V) {
              session.lastVoltageV = value;
            }
            break;
          default:
            break;
        }
      }
    }
  }

  private emitMetric(session: ChargePointSession, metric: MetricType, value: number): void {
    const candidate = {
      timestamp: Date.now(),
      deviceId: session.chargePointId,
      protocol: this.protocol,
      metric,
      value,
      qualityIndicator: 'GOOD' as const,
      role: 'ev' as const,
    };

    const parsed = energyDatapointSchema.safeParse(candidate);
    if (parsed.success) {
      this.emitter.emit('data', parsed.data);
      this.lastSuccessMs = Date.now();
      this.consecutiveErrors = 0;
    } else {
      this.consecutiveErrors++;
      writeToDLQ({
        ts: Date.now(),
        source: session.chargePointId,
        rawPayload: JSON.stringify(candidate),
        error: parsed.error.message,
        protocol: this.protocol,
      });
      recordAdapterDlq(this.id, this.protocol);
    }
  }

  private sendCallResult(ws: WebSocket, messageId: string, payload: Record<string, unknown>): void {
    if (ws.readyState !== WebSocket.OPEN) return;
    ws.send(JSON.stringify([OCPP_CALLRESULT, messageId, payload]));
  }

  private sendCallError(
    ws: WebSocket,
    messageId: string,
    errorCode: string,
    errorDescription: string,
  ): void {
    if (ws.readyState !== WebSocket.OPEN) return;
    ws.send(JSON.stringify([OCPP_CALLERROR, messageId, errorCode, errorDescription, {}]));
  }
}

export function createOcppCsmsAdapterFromEnv(
  env: NodeJS.ProcessEnv = process.env,
): OcppCsmsProtocolAdapter | null {
  if (!isOcppCsmsSp0Enabled(env)) return null;
  const portRaw = env.OCPP_CSMS_PORT?.trim();
  if (!portRaw) return null;
  const port = Number(portRaw);
  if (!Number.isFinite(port) || port < 1 || port > 65_535) return null;

  return new OcppCsmsProtocolAdapter({
    id: env.OCPP_CSMS_ADAPTER_ID?.trim() || 'ocpp-csms-01',
    host: env.OCPP_CSMS_HOST?.trim() || '0.0.0.0',
    port,
    path: env.OCPP_CSMS_PATH?.trim() || '/ocpp',
    maxSessions: resolveOcppCsmsMaxSessions(env),
    pingIntervalMs: resolveOcppCsmsPingIntervalMs(env),
  });
}

function writeToDLQ(entry: DLQEntry): void {
  if (dlqLineCount >= MAX_DLQ_LINES) return;
  try {
    mkdirSync(API_RUNTIME_DIR, { recursive: true });
    appendFileSync(DEAD_LETTER_QUEUE_PATH, `${JSON.stringify(entry)}\n`, 'utf8');
    dlqLineCount++;
  } catch {
    /* best-effort */
  }
}
