/**
 * OpenADR Hardware Dispatch — translates active DR events into hardware commands.
 *
 * Called by OpenADR31Adapter when LOAD_CONTROL or SIMPLE events change aggregate state.
 * Dispatches SET_HEAT_PUMP_MODE / SET_HEAT_PUMP_POWER / SET_EV_POWER to connected adapters.
 */

import type { ActiveDREvent } from './adapters/contrib/openadr-3-1';
import type { AdapterCommand } from './adapters/EnergyAdapter';
import { dispatchHardwareCommand } from './hardware-command-dispatch';
import type { AdapterId } from './useEnergyStore';

/** Optional explicit target adapters per domain for multi-adapter DR dispatch (CID-003). */
export interface OpenADRCommandTargets {
  heatPump?: AdapterId;
  evCharger?: AdapterId;
}

interface DispatchSnapshot {
  sgReadyMode?: number;
  evMaxPowerW?: number;
  hvacMaxPowerW?: number;
}

const lastDispatchedByDestination = new Map<string, number | string | boolean>();

/** @internal Test helper */
export function resetOpenADRHardwareDispatchState(): void {
  lastDispatchedByDestination.clear();
}

function snapshotFromEvent(event: ActiveDREvent): DispatchSnapshot {
  const snap: DispatchSnapshot = {};

  if (event.eventType === 'SIMPLE' && event.simpleLevel !== undefined) {
    snap.sgReadyMode = Math.min(4, Math.max(1, event.simpleLevel + 1));
  }

  if (event.eventType === 'LOAD_CONTROL') {
    if (event.evMaxPowerW !== undefined) snap.evMaxPowerW = event.evMaxPowerW;
    if (event.hvacMaxPowerW !== undefined) snap.hvacMaxPowerW = event.hvacMaxPowerW;
  }

  return snap;
}

function commandsFromSnapshot(
  snap: DispatchSnapshot,
  targets?: OpenADRCommandTargets,
): AdapterCommand[] {
  const commands: AdapterCommand[] = [];

  if (snap.sgReadyMode !== undefined) {
    commands.push({
      type: 'SET_HEAT_PUMP_MODE',
      value: snap.sgReadyMode,
      ...(targets?.heatPump !== undefined ? { targetAdapterId: targets.heatPump } : {}),
    });
  }
  if (snap.hvacMaxPowerW !== undefined) {
    commands.push({
      type: 'SET_HEAT_PUMP_POWER',
      value: snap.hvacMaxPowerW,
      ...(targets?.heatPump !== undefined ? { targetAdapterId: targets.heatPump } : {}),
    });
  }
  if (snap.evMaxPowerW !== undefined) {
    commands.push({
      type: 'SET_EV_POWER',
      value: snap.evMaxPowerW,
      ...(targets?.evCharger !== undefined ? { targetAdapterId: targets.evCharger } : {}),
    });
  }

  return commands;
}

function destinationKey(command: AdapterCommand): string {
  return `${command.type}::${command.targetAdapterId ?? ''}`;
}

async function dispatchChangedCommands(
  snap: DispatchSnapshot,
  targets: OpenADRCommandTargets | undefined,
  invalidateAbsent: boolean,
): Promise<number> {
  const commands = commandsFromSnapshot(snap, targets);
  if (invalidateAbsent) {
    const activeTypes = new Set(commands.map((command) => command.type));
    for (const cachedKey of [...lastDispatchedByDestination.keys()]) {
      const separatorIndex = cachedKey.indexOf('::');
      const commandType = separatorIndex >= 0 ? cachedKey.slice(0, separatorIndex) : cachedKey;
      if (!activeTypes.has(commandType as AdapterCommand['type'])) {
        lastDispatchedByDestination.delete(cachedKey);
      }
    }
  }

  let accepted = 0;
  for (const command of commands) {
    const key = destinationKey(command);
    if (lastDispatchedByDestination.get(key) === command.value) {
      continue;
    }
    const ok = await dispatchHardwareCommand(command);
    if (ok) {
      lastDispatchedByDestination.set(key, command.value);
      accepted++;
    }
  }
  return accepted;
}

/**
 * Dispatch hardware commands for a single DR event when values or targets change.
 */
export async function dispatchOpenADRHardwareActions(
  event: ActiveDREvent,
  targets?: OpenADRCommandTargets,
): Promise<number> {
  const snap = snapshotFromEvent(event);
  return dispatchChangedCommands(snap, targets, false);
}

/**
 * Dispatch aggregate DR state rebuilt from all active events.
 */
export async function dispatchOpenADRAggregateState(
  state: {
    sgReady?: 1 | 2 | 3 | 4;
    evMaxPowerW?: number;
    hvacMaxPowerW?: number;
  },
  targets?: OpenADRCommandTargets,
): Promise<number> {
  const snap: DispatchSnapshot = {
    ...(state.sgReady !== undefined ? { sgReadyMode: state.sgReady } : {}),
    ...(state.evMaxPowerW !== undefined ? { evMaxPowerW: state.evMaxPowerW } : {}),
    ...(state.hvacMaxPowerW !== undefined ? { hvacMaxPowerW: state.hvacMaxPowerW } : {}),
  };

  return dispatchChangedCommands(snap, targets, true);
}
