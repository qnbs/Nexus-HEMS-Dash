import type { AdapterCommand } from '../core/adapters/EnergyAdapter';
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
    case 'SET_HEAT_PUMP_MODE':
      setOrRelease(controls, 'heatPumpPower', SG_READY_POWER_W[String(value) as HpMode]);
      return true;
    case 'SET_HEAT_PUMP_POWER':
      setOrRelease(controls, 'heatPumpPower', Number(value));
      return true;
    default:
      return false;
  }
}
