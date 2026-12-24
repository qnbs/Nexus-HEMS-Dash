import type { NextFunction, Request, RequestHandler, Response } from 'express';
import type { CommandOutcome } from '../data/command-audit.js';
import {
  type CommandAuditDetails,
  type CommandAuditOrigin,
  recordCommandAudit,
} from '../services/audited-command-dispatch.js';
import type { JWTScope } from './auth.js';

type RequestAuditDetails = Omit<CommandAuditDetails, 'clientId' | 'scope' | 'outcome' | 'reason'>;

interface RequestAudit {
  origin: CommandAuditOrigin;
  /** Outcome recorded when the current step answers the request itself. */
  setStage(outcome: CommandOutcome): void;
  record(outcome: CommandOutcome, reason?: string): void;
  /** Call before handing over to `dispatchAuditedCommand`, which writes its own entry. */
  handOver(): void;
}

const audits = new WeakMap<Response, RequestAudit>();

export function getRequestAudit(res: Response): RequestAudit {
  const audit = audits.get(res);
  if (!audit) throw new Error('auditCommandRequest is missing on this route');
  return audit;
}

/**
 * Guarantees one audit entry per answered request. Every answer ends in `res.end`, also `send`,
 * `sendStatus` and Express's error handler. If no step has recorded anything by then, the request is
 * audited with its stage. A client that disconnects changes nothing: the command may still run.
 */
export function auditCommandRequest(
  describe: (body: unknown) => RequestAuditDetails,
): RequestHandler {
  return (req, res, next) => {
    const payload = res.locals.jwtPayload as { sub?: string; scope?: JWTScope } | undefined;
    const client = { clientId: payload?.sub ?? 'unknown', scope: payload?.scope ?? 'read' };
    const details = describe(req.body);
    let stage: CommandOutcome = 'rejected_validation';
    let recorded = false;

    const audit: RequestAudit = {
      origin: {
        ...client,
        commandId: details.commandId,
        idempotencyKey: details.idempotencyKey,
      },
      setStage: (outcome) => {
        stage = outcome;
      },
      record: (outcome, reason) => {
        if (recorded) return;
        recorded = true;
        recordCommandAudit({ ...details, ...client, outcome, reason });
      },
      handOver: () => {
        recorded = true;
      },
    };
    audits.set(res, audit);

    const sendJson = res.json.bind(res);
    res.json = (body: unknown) => {
      const error = (body as { error?: unknown } | null | undefined)?.error;
      audit.record(stage, typeof error === 'string' ? error : `HTTP ${res.statusCode}`);
      return sendJson(body);
    };
    const end = res.end.bind(res) as (...args: unknown[]) => Response;
    res.end = ((...args: unknown[]) => {
      audit.record(stage, `HTTP ${res.statusCode}`);
      return end(...args);
    }) as Response['end'];
    next();
  };
}

/** For middleware that also serves routes without a command audit, where this does nothing. */
export function setAuditStage(res: Response, outcome: CommandOutcome): void {
  audits.get(res)?.setStage(outcome);
}

/** Runs `handler` and audits the request with `outcome` if the handler answers it. */
export function auditStage(outcome: CommandOutcome, handler: RequestHandler): RequestHandler {
  return (req: Request, res: Response, next: NextFunction) => {
    getRequestAudit(res).setStage(outcome);
    return handler(req, res, next);
  };
}
