import { describe, expect, it } from 'vitest';
import { createEnergyCommands } from './providers/energy-commands';
import type { CommandContext } from './types';

/** The energy values of the app are in watts. */
const context = {
  locale: 'de',
  energy: {
    pvPower: 4200,
    houseLoad: 1500,
    gridPower: -2700,
    batterySoC: 50,
    batteryPower: 0,
    priceCurrent: 0.15,
    evPower: 0,
  },
} as unknown as CommandContext;

const command = (id: string) => createEnergyCommands().find((entry) => entry.id === id);
const values = (id: string) =>
  command(id)
    ?.preview?.(context)
    ?.metrics?.map(({ value }) => value);

describe('energy commands', () => {
  it('shows watts as kilowatts in the language of the app', () => {
    expect(values('energy.optimizeSurplus')).toEqual(['4,20 kW', '1,50 kW']);
    expect(values('energy.viewGrid')).toEqual(['-2,70 kW']);
  });

  it('shows the price in cents', () => {
    expect(values('energy.viewTariffs')).toEqual(['15,0 ct/kWh']);
  });

  it('suggests using a surplus only from 500 watts', () => {
    const when = command('energy.optimizeSurplus')?.when;
    expect(when?.(context)).toBe(true);
    expect(
      when?.({ ...context, energy: { ...context.energy, pvPower: 400, houseLoad: 100 } }),
    ).toBe(false);
  });
});
