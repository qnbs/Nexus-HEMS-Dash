/**
 * The only way to send a command to a protocol adapter. In live mode an entry is written before the
 * dispatch, and a command that cannot be recorded is not sent. The entry with the result is written
 * directly after the dispatch, before any ledger or response step that could still fail.
 */

import { randomUUID } from 'node:crypto';
import { isBlockedOnLiveHardware, LIVE_BATTERY_BLOCKED_ERROR } from '@nexus-hems/shared-types';
import { getEffectiveAdapterMode } from '../config/adapter-mode.js';
import { logger } from '../core/logger.js';
import {
  type CommandAuditEntry,
  type CommandOutcome,
  writeCommandAuditEntry,
} from '../data/command-audit.js';
import { dispatchProtocolCommand } from '../protocols/ProtocolCommandRouter.js';
import {
  type ProtocolCommandRequest,
  type ProtocolCommandResult,
  resolveProtocolDispatchOutcome,
} from '../protocols/protocol-command.js';

export type CommandAuditDetails = Omit<CommandAuditEntry, 'ts' | 'eventId' | 'mode'>;
export type CommandAuditOrigin = Pick<
  CommandAuditEntry,
  'clientId' | 'scope' | 'commandId' | 'idempotencyKey'
>;

/** Stopping a charging session is always sent, because blocking it would be the larger risk. */
const SENT_WITHOUT_AUDIT: ReadonlySet<ProtocolCommandRequest['type']> = new Set(['STOP_CHARGING']);

/** Returns whether the entry was written. */
export function recordCommandAudit(details: CommandAuditDetails): boolean {
  return writeCommandAuditEntry({
    ...details,
    ts: Date.now(),
    eventId: randomUUID(),
    mode: getEffectiveAdapterMode(),
  });
}

function auditOutcome(result: ProtocolCommandResult): CommandOutcome {
  const outcome = resolveProtocolDispatchOutcome(result);
  if (outcome === 'unknown') return 'unknown';
  if (outcome === 'confirmed_success') return 'accepted';
  // No adapter took the command, so nothing was sent.
  return result.handled ? 'rejected_dispatch' : 'rejected_validation';
}

export async function dispatchAuditedCommand(
  command: ProtocolCommandRequest,
  origin: CommandAuditOrigin,
): Promise<ProtocolCommandResult> {
  const record = (outcome: CommandOutcome, reason?: string, adapterId?: string): boolean =>
    recordCommandAudit({
      ...origin,
      commandType: command.type,
      value: command.value,
      outcome,
      reason,
      targetAdapterId: adapterId ?? command.targetAdapterId,
      chargePointId: command.chargePointId,
    });

  const live = getEffectiveAdapterMode() === 'live';
  if (live && isBlockedOnLiveHardware(command.type)) {
    record('rejected_dispatch', LIVE_BATTERY_BLOCKED_ERROR);
    return {
      handled: true,
      success: false,
      error: LIVE_BATTERY_BLOCKED_ERROR,
      dispatchOutcome: 'confirmed_failure',
    };
  }

  if (live && !record('attempted')) {
    const context = { commandType: command.type, commandId: origin.commandId };
    if (!SENT_WITHOUT_AUDIT.has(command.type)) {
      logger.error('Live command rejected: the audit entry could not be written', context);
      return {
        handled: true,
        success: false,
        error: 'Command not sent: the audit entry could not be written',
        dispatchOutcome: 'confirmed_failure',
      };
    }
    logger.error('Live command sent without an audit entry', context);
  }

  let result: ProtocolCommandResult;
  try {
    result = await dispatchProtocolCommand(command);
  } catch (error) {
    // The command may have left before the error, so its effect is not known.
    record('unknown', error instanceof Error ? error.message : String(error));
    throw error;
  }
  const outcome = auditOutcome(result);
  const fallback = outcome === 'accepted' ? undefined : 'Command dispatch did not succeed';
  record(outcome, result.error ?? fallback, result.adapterId);
  return result;
}
