/**
 * Routes validated WS commands to live backend protocol adapters.
 */

import type {
  IProtocolCommandHandler,
  ProtocolCommandRequest,
  ProtocolCommandResult,
} from './protocol-command.js';
import { isProtocolCommandHandler, validateProtocolCommandRequest } from './protocol-command.js';

const handlers: IProtocolCommandHandler[] = [];

export function registerProtocolCommandHandler(handler: IProtocolCommandHandler): void {
  if (handlers.includes(handler)) return;
  handlers.push(handler);
}

export function registerCommandCapableAdapter(adapter: unknown): void {
  if (isProtocolCommandHandler(adapter)) {
    registerProtocolCommandHandler(adapter);
  }
}

export function unregisterCommandCapableAdapter(adapter: unknown): void {
  if (isProtocolCommandHandler(adapter)) {
    unregisterProtocolCommandHandler(adapter);
  }
}

export function unregisterProtocolCommandHandler(handler: IProtocolCommandHandler): void {
  const index = handlers.indexOf(handler);
  if (index >= 0) handlers.splice(index, 1);
}

/** @internal Test helper — clears all registered handlers. */
export function clearProtocolCommandHandlers(): void {
  handlers.length = 0;
}

export function getProtocolCommandHandlerCount(): number {
  return handlers.length;
}

function normalizeHandlerId(handler: IProtocolCommandHandler): string | undefined {
  if (typeof handler.id !== 'string') return undefined;
  const trimmed = handler.id.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

type TargetResolution =
  | { ok: true; handler: IProtocolCommandHandler; handlerId: string | undefined }
  | { ok: false; result: ProtocolCommandResult };

function resolveExplicitTarget(
  commandType: ProtocolCommandRequest['type'],
  targetAdapterId: string,
): TargetResolution {
  const registeredMatches = handlers.filter((h) => normalizeHandlerId(h) === targetAdapterId);
  if (registeredMatches.length === 0) {
    return {
      ok: false,
      result: {
        handled: false,
        success: false,
        error: `Target adapter '${targetAdapterId}' is not registered`,
      },
    };
  }
  if (registeredMatches.length > 1) {
    return {
      ok: false,
      result: {
        handled: false,
        success: false,
        error: `Ambiguous target adapter '${targetAdapterId}': multiple handlers registered with the same id`,
      },
    };
  }
  const [target] = registeredMatches;
  if (!target?.supportsCommand(commandType)) {
    return {
      ok: false,
      result: {
        handled: false,
        success: false,
        adapterId: targetAdapterId,
        error: `Target adapter '${targetAdapterId}' does not support command '${commandType}'`,
      },
    };
  }
  return { ok: true, handler: target, handlerId: targetAdapterId };
}

function resolveImplicitSingleTarget(
  commandType: ProtocolCommandRequest['type'],
): TargetResolution {
  const supporting = handlers.filter((h) => h.supportsCommand(commandType));
  if (supporting.length === 0) {
    return { ok: false, result: { handled: false, success: false } };
  }
  if (supporting.length > 1) {
    const candidates = supporting.map((h) => normalizeHandlerId(h) ?? '<unnamed>').sort();
    return {
      ok: false,
      result: {
        handled: false,
        success: false,
        error: `Ambiguous target for command '${commandType}': multiple handlers support it (${candidates.join(', ')}); specify targetAdapterId`,
      },
    };
  }
  const [sole] = supporting;
  if (!sole) {
    return { ok: false, result: { handled: false, success: false } };
  }
  return { ok: true, handler: sole, handlerId: normalizeHandlerId(sole) };
}

/**
 * Dispatch a validated command to a uniquely resolved protocol command handler.
 *
 * Fail-closed target resolution (CID-002):
 * - When `targetAdapterId` is specified, dispatches strictly to that uniquely
 *   registered supporting handler (never falls through to another handler).
 * - When `targetAdapterId` is omitted and multiple handlers support the command,
 *   fails closed with an ambiguity error and invokes zero handlers.
 * - Single-target deployments with exactly one supporting handler retain
 *   backward compatibility when `targetAdapterId` is omitted.
 */
export async function dispatchProtocolCommand(
  command: ProtocolCommandRequest,
): Promise<ProtocolCommandResult> {
  const validation = validateProtocolCommandRequest(command);
  if (!validation.valid) {
    return { handled: false, success: false, error: validation.error };
  }

  const validated = validation.command;
  const resolution =
    validated.targetAdapterId !== undefined
      ? resolveExplicitTarget(validated.type, validated.targetAdapterId)
      : resolveImplicitSingleTarget(validated.type);

  if (!resolution.ok) {
    return resolution.result;
  }

  const dispatchPayload: ProtocolCommandRequest = {
    type: validated.type,
    value: validated.value,
    ...(validated.targetAdapterId ? { targetAdapterId: validated.targetAdapterId } : {}),
    ...(validated.chargePointId ? { chargePointId: validated.chargePointId } : {}),
  };

  try {
    return await resolution.handler.sendCommand(dispatchPayload);
  } catch (err) {
    return {
      handled: true,
      success: false,
      ...(resolution.handlerId ? { adapterId: resolution.handlerId } : {}),
      error: err instanceof Error ? err.message : String(err),
    };
  }
}
