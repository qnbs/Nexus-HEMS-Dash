/**
 * Simulated plant for demo mode: one day of a 10 kWp home with battery, heat pump and wallbox.
 * Every step is balanced: PV + battery + grid = house + heat pump + EV.
 */
import type { EnergyData } from '../types';

const STEPS_PER_DAY = 240;
const STEP_HOURS = 24 / STEPS_PER_DAY;
/** The demo starts at 13:00: sun, a charging car, a filling battery and export to the grid. */
export const DEMO_START_STEP = 13 / STEP_HOURS;

const BATTERY_WH = 12_000;
const BATTERY_MAX_W = 1_600;
const BATTERY_MIN_WH = 1_800;

const peak = (hour: number, center: number, width: number): number =>
  Math.exp(-(((hour - center) / width) ** 2));
const between = (hour: number, from: number, to: number): boolean => hour >= from && hour < to;

function pvPowerAt(hour: number): number {
  const sun = Math.max(0, Math.sin((Math.PI * (hour - 6)) / 14)) ** 1.6;
  const clouds = 0.12 * (1 + Math.sin(hour * 5.3)) * (0.5 + 0.5 * Math.sin(hour * 1.7));
  return Math.round(8_800 * sun * (1 - clouds));
}

function houseLoadAt(hour: number): number {
  const activity =
    500 * peak(hour, 7.5, 1.2) + 800 * peak(hour, 12.6, 0.9) + 1_500 * peak(hour, 19.2, 1.8);
  return Math.round(560 + activity + 50 * Math.sin(hour * 11));
}

/** Fixed set points from commands, in watts. A missing value leaves the device in automatic mode. */
export interface DemoControls {
  /** Positive = charging, negative = discharging. */
  batteryPower?: number;
  evPower?: number;
  heatPumpPower?: number;
}

/** Power of every device at one step. The grid covers what is left, so each step is balanced. */
function powerFlowAt(hour: number, storedWh: number, controls: DemoControls) {
  const pvPower = pvPowerAt(hour);
  const houseLoad = houseLoadAt(hour);
  const heatPumpPower =
    controls.heatPumpPower ??
    (between(hour, 5, 7.5) || between(hour, 11.5, 14.5) || between(hour, 17.5, 21)
      ? Math.round(1_150 + 60 * Math.sin(hour * 6))
      : 0);
  const evPower =
    controls.evPower ?? (between(hour, 10, 14.5) ? Math.round(3_650 + 40 * Math.sin(hour * 9)) : 0);

  const surplus = pvPower - houseLoad - heatPumpPower - evPower;
  // Like most home batteries: charge from surplus, discharge only for the house.
  const wanted =
    controls.batteryPower ??
    (surplus > 0
      ? Math.min(surplus, BATTERY_MAX_W)
      : -Math.min(Math.max(0, houseLoad - pvPower), BATTERY_MAX_W));
  const batteryPower =
    wanted > 0
      ? Math.floor(Math.min(wanted, (BATTERY_WH - storedWh) / STEP_HOURS))
      : -Math.floor(Math.min(-wanted, Math.max(0, storedWh - BATTERY_MIN_WH) / STEP_HOURS));

  return {
    pvPower,
    houseLoad,
    heatPumpPower,
    evPower,
    batteryPower: batteryPower || 0,
    gridPower: batteryPower - surplus,
  };
}

function batteryStateAt(storedWh: number) {
  const batterySoC = Math.round((storedWh / BATTERY_WH) * 1_000) / 10;
  return { batterySoC, batteryVoltage: Math.round((48 + batterySoC * 0.06) * 10) / 10 };
}

function simulateDay(startWh: number): { steps: EnergyData[]; endWh: number } {
  let storedWh = startWh;
  let yieldWh = 0;
  const steps = Array.from({ length: STEPS_PER_DAY }, (_, step): EnergyData => {
    const hour = step * STEP_HOURS;
    const tariffHour = Math.floor(hour);
    const flow = powerFlowAt(hour, storedWh, {});
    const { pvPower } = flow;
    storedWh += flow.batteryPower * STEP_HOURS;
    yieldWh += pvPower * STEP_HOURS;

    return {
      ...flow,
      ...batteryStateAt(storedWh),
      gridVoltage: Math.round((230 + pvPower / 3_500 + 0.6 * Math.sin(hour * 7)) * 10) / 10,
      pvYieldToday: Math.round(yieldWh / 100) / 10,
      priceCurrent:
        Math.round(
          (0.29 +
            0.04 * peak(tariffHour, 8, 1.5) +
            0.09 * peak(tariffHour, 19, 2) -
            0.14 * peak(tariffHour, 13, 2.5)) *
            1_000,
        ) / 1_000,
    };
  });
  return { steps, endWh: storedWh };
}

// The second day starts with the charge left over from the first, so the days join without a jump.
const DEMO_DAY = simulateDay(simulateDay(BATTERY_WH / 2).endWh).steps;

/** Simulated values for a step; steps continue into the next day. */
export function getDemoEnergy(step: number): EnergyData {
  return DEMO_DAY[Math.trunc(step) % STEPS_PER_DAY] ?? DEMO_ENERGY_DATA;
}

/** The simulated plant from a given step on, with set points that differ from the prepared day. */
export function createControlledDemo(startStep: number) {
  let step = startStep;
  let storedWh = (getDemoEnergy(startStep).batterySoC / 100) * BATTERY_WH;
  const controls: DemoControls = {};
  const current = (): EnergyData => ({
    ...getDemoEnergy(step),
    ...powerFlowAt((step % STEPS_PER_DAY) * STEP_HOURS, storedWh, controls),
    ...batteryStateAt(storedWh),
  });
  return {
    controls,
    current,
    advance(): EnergyData {
      step += 1;
      const shown = current();
      // As in the prepared day, the charge shown includes the power shown.
      storedWh += shown.batteryPower * STEP_HOURS;
      return { ...shown, ...batteryStateAt(storedWh) };
    },
  };
}

export const DEMO_ENERGY_DATA: EnergyData = DEMO_DAY[DEMO_START_STEP] as EnergyData;

/** Whether an energy flow has been written to the store. */
export function hasEnergyFlow(data: EnergyData): boolean {
  return (
    data.pvPower !== 0 || data.gridPower !== 0 || data.batteryPower !== 0 || data.houseLoad !== 0
  );
}

/**
 * Returns demo data or the real store data depending on connection status.
 */
export function getDisplayData(storeData: EnergyData, connected: boolean): EnergyData {
  return connected || hasEnergyFlow(storeData) ? storeData : DEMO_ENERGY_DATA;
}
