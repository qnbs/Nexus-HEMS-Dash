/**
 * Controller Command Bridge — dispatches merged ControllerPipeline outputs to hardware.
 *
 * Maps controller outputs (sgReadyMode, essPowerW, evCurrentA) to AdapterCommand types
 * and sends them via sendAdapterCommand. Tracks last-dispatched values to avoid
 * oscillation spam (minimum interval per command type).
 */

import type { AdapterCommand } from './adapters/EnergyAdapter';
import type { ControllerOutput } from './energy-controllers';
import { dispatchHardwareCommand } from './hardware-command-dispatch';
import type { AdapterId } from './useEnergyStore';

/** Optional explicit target adapters per domain for multi-adapter deployments (CID-003). */
export interface ControllerCommandTargets {
  heatPump?: AdapterId;
  battery?: AdapterId;
  evCharger?: AdapterId;
}

const MIN_DISPATCH_INTERVAL_MS = 60_000;

interface DispatchRecord {
  value: number;
  lastAt: number;
}

const dispatchHistory = new Map<string, DispatchRecord>();

/** @internal Test helper — resets debounce state. */
export function resetControllerCommandBridgeState(): void {
  dispatchHistory.clear();
}

function commandsFromOutput(
  output: ControllerOutput,
  targets?: ControllerCommandTargets,
): AdapterCommand[] {
  const commands: AdapterCommand[] = [];

  if (output.sgReadyMode !== undefined) {
    commands.push({
      type: 'SET_HEAT_PUMP_MODE',
      value: output.sgReadyMode,
      ...(targets?.heatPump !== undefined ? { targetAdapterId: targets.heatPump } : {}),
    });
  }
  if (output.essPowerW !== undefined) {
    commands.push({
      type: 'SET_BATTERY_POWER',
      value: output.essPowerW,
      ...(targets?.battery !== undefined ? { targetAdapterId: targets.battery } : {}),
    });
  }
  if (output.evCurrentA !== undefined) {
    commands.push({
      type: 'SET_EV_CURRENT',
      value: output.evCurrentA,
      ...(targets?.evCharger !== undefined ? { targetAdapterId: targets.evCharger } : {}),
    });
  }

  return commands;
}

function dispatchHistoryKey(
  domain: 'sgReadyMode' | 'essPowerW' | 'evCurrentA',
  targetAdapterId: string | undefined,
): string {
  return `${domain}::${targetAdapterId ?? ''}`;
}

function shouldDispatch(
  domain: 'sgReadyMode' | 'essPowerW' | 'evCurrentA',
  targetAdapterId: string | undefined,
  value: number,
  now: number,
): boolean {
  const prev = dispatchHistory.get(dispatchHistoryKey(domain, targetAdapterId));
  if (prev && prev.value === value && now - prev.lastAt < MIN_DISPATCH_INTERVAL_MS) {
    return false;
  }
  return true;
}

/**
 * Dispatch controller pipeline outputs to connected adapters.
 * Returns the number of commands successfully accepted.
 */
export async function dispatchControllerOutputs(
  output: ControllerOutput,
  targets?: ControllerCommandTargets,
): Promise<number> {
  const now = Date.now();
  let accepted = 0;

  for (const command of commandsFromOutput(output, targets)) {
    const key =
      command.type === 'SET_HEAT_PUMP_MODE' && typeof command.value === 'number'
        ? ('sgReadyMode' as const)
        : command.type === 'SET_BATTERY_POWER' && typeof command.value === 'number'
          ? ('essPowerW' as const)
          : command.type === 'SET_EV_CURRENT' && typeof command.value === 'number'
            ? ('evCurrentA' as const)
            : null;

    if (key === null || typeof command.value !== 'number') continue;
    if (!shouldDispatch(key, command.targetAdapterId, command.value, now)) continue;

    const ok = await dispatchHardwareCommand(command);
    if (!ok) continue;

    accepted++;
    dispatchHistory.set(dispatchHistoryKey(key, command.targetAdapterId), {
      value: command.value,
      lastAt: now,
    });
  }

  return accepted;
}
