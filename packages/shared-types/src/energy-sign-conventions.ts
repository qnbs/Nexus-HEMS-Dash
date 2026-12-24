/**
 * Canonical power sign conventions for UI, adapters, and documentation (Wave 8).
 * All values are watts unless noted.
 */

export const ENERGY_SIGN_CONVENTIONS = {
  /** Positive: power drawn from grid; negative: feed-in / export. */
  gridPowerW: 'import_positive_export_negative',
  /** Positive: battery charging; negative: discharging. Measured values and commands alike. */
  batteryPowerW: 'charge_positive_discharge_negative',
  /** Positive: EV charging; negative: V2G discharge to site. */
  evPowerW: 'charge_positive_discharge_negative',
  /** PV production is always non-negative. */
  pvPowerW: 'production_non_negative',
} as const;

export type EnergySignConventionKey = keyof typeof ENERGY_SIGN_CONVENTIONS;

export type BatteryDirection = 'charging' | 'discharging' | 'idle';

/** Powers up to this amount are measurement noise, not a battery at work. */
const BATTERY_IDLE_UP_TO_W = 10;

/** The one place that turns the sign of a battery power into a direction. */
export function batteryDirection(powerW: number): BatteryDirection {
  if (powerW > BATTERY_IDLE_UP_TO_W) return 'charging';
  if (powerW < -BATTERY_IDLE_UP_TO_W) return 'discharging';
  return 'idle';
}

/** Splits a battery power into two amounts that are never negative. */
export function splitBatteryPower(powerW: number): { chargeW: number; dischargeW: number } {
  return { chargeW: Math.max(0, powerW), dischargeW: Math.max(0, -powerW) };
}
