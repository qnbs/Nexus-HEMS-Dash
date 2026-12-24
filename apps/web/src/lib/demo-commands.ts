import type { AdapterCommand } from '../core/adapters/EnergyAdapter';
import { useAppStore } from '../store';
import type { HpMode } from '../types';
import type { DemoControls } from './demo-data';
import { SG_READY_POWER_W } from './sg-ready';

/** Charging power of the simulated wallbox after a plain start command. */
const DEMO_EV_START_W = 3_700;

let activeHandler: ((command: AdapterCommand) => boolean) | null = null;

/** Set by the demo feed while it runs. */
export function setDemoCommandHandler(handler: typeof activeHandler): void {
  activeHandler = handler;
}

export function isDemoCommandHandlerActive(): boolean {
  return activeHandler !== null;
}

/** Lets the running demo carry out a command. `false`: no demo, or it cannot show this command. */
export function runDemoCommand(command: AdapterCommand): boolean {
  return activeHandler?.(command) ?? false;
}

function setOrRelease(controls: DemoControls, key: keyof DemoControls, watts: number | null): void {
  if (watts === null) delete controls[key];
  else controls[key] = watts;
}

/** Applies a command to the simulated devices. Returns `false` for commands without a visible effect. */
export function applyDemoCommand({ type, value }: AdapterCommand, controls: DemoControls): boolean {
  const { updateFloorplan } = useAppStore.getState();
  switch (type) {
    case 'SET_BATTERY_POWER':
      // 0 is the "automatic" button.
      setOrRelease(controls, 'batteryPower', Number(value) || null);
      return true;
    case 'SET_EV_POWER':
      setOrRelease(controls, 'evPower', Number(value));
      return true;
    case 'START_CHARGING':
      setOrRelease(controls, 'evPower', DEMO_EV_START_W);
      return true;
    case 'STOP_CHARGING':
      setOrRelease(controls, 'evPower', 0);
      return true;
    case 'SET_HEAT_PUMP_MODE': {
      const mode = String(value) as HpMode;
      // Mode 2 is normal operation.
      setOrRelease(controls, 'heatPumpPower', mode === '2' ? null : SG_READY_POWER_W[mode]);
      return true;
    }
    case 'SET_HEAT_PUMP_POWER':
      setOrRelease(controls, 'heatPumpPower', Number(value));
      return true;
    case 'KNX_TOGGLE_LIGHTS':
      updateFloorplan({ lightsOn: value === true });
      return true;
    case 'KNX_TOGGLE_WINDOW':
      updateFloorplan({ windowOpen: value === true });
      return true;
    case 'KNX_SET_TEMPERATURE':
      updateFloorplan({ roomTemperature: Number(value) });
      return true;
    default:
      return false;
  }
}
