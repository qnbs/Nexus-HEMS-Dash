/**
 * The only way to send a command to a protocol adapter. The audit entry is written directly after
 * the dispatch, before any ledger or response step that could still fail.
 */

import { randomUUID } from 'node:crypto';
import { getEffectiveAdapterMode } from '../config/adapter-mode.js';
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

export function recordCommandAudit(details: CommandAuditDetails): void {
  writeCommandAuditEntry({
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
  const record = (outcome: CommandOutcome, reason?: string, adapterId?: string): void =>
    recordCommandAudit({
      ...origin,
      commandType: command.type,
      value: command.value,
      outcome,
      reason,
      targetAdapterId: adapterId ?? command.targetAdapterId,
      chargePointId: command.chargePointId,
    });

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
