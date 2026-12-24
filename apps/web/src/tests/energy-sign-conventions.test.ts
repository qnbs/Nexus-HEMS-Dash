import {
  batteryDirection,
  ENERGY_SIGN_CONVENTIONS,
  splitBatteryPower,
} from '@nexus-hems/shared-types';
import { describe, expect, it } from 'vitest';

describe('ENERGY_SIGN_CONVENTIONS', () => {
  it('documents canonical power sign semantics for adapters and UI', () => {
    expect(ENERGY_SIGN_CONVENTIONS.gridPowerW).toBe('import_positive_export_negative');
    expect(ENERGY_SIGN_CONVENTIONS.batteryPowerW).toBe('charge_positive_discharge_negative');
    expect(ENERGY_SIGN_CONVENTIONS.evPowerW).toBe('charge_positive_discharge_negative');
    expect(ENERGY_SIGN_CONVENTIONS.pvPowerW).toBe('production_non_negative');
  });

  it('reads a positive battery power as charging', () => {
    expect(batteryDirection(1)).toBe('charging');
    expect(batteryDirection(-1)).toBe('discharging');
    expect(batteryDirection(0)).toBe('idle');
    expect(batteryDirection(10, 10)).toBe('idle');
    expect(batteryDirection(-10, 10)).toBe('idle');
    expect(splitBatteryPower(500)).toEqual({ chargeW: 500, dischargeW: 0 });
    expect(splitBatteryPower(-500)).toEqual({ chargeW: 0, dischargeW: 500 });
  });
});
