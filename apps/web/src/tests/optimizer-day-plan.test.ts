import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { OptimizationResult } from '../lib/mpc-optimizer';
import { numberFormat } from '../lib/number-format';
import type { EnergyData, StoredSettings } from '../types';

const energy = {
  pvPower: 0,
  houseLoad: 500,
  heatPumpPower: 0,
  evPower: 0,
  gridPower: 500,
  batterySoC: 20,
  priceCurrent: 0.3,
} as EnergyData;
const settings = { chargeThreshold: 0.2, maxGridImportKw: 10 } as StoredSettings;

/** A day plan whose current slot moves the given power. */
function plan(batteryPowerW: number, expectedGridW: number, totalCostEur = 0) {
  return {
    schedule: [{ start: Date.now(), durationMin: 15, batteryPowerW, expectedGridW }],
    selfConsumptionRate: 0.8,
    totalCostEur,
  } as unknown as OptimizationResult;
}

describe('suggestions from the day plan', () => {
  // The module keeps the last plan, so every test loads it afresh.
  beforeEach(() => vi.resetModules());
  afterEach(() => vi.restoreAllMocks());

  async function suggest(result: OptimizationResult) {
    const { mpcOptimizer: optimizer } = await import('../lib/mpc-optimizer');
    vi.spyOn(optimizer, 'optimizeDayAhead').mockReturnValue(result);
    const { buildOptimizerRecommendations, runMpcOptimization } = await import('../lib/optimizer');
    runMpcOptimization(energy, settings);
    return buildOptimizerRecommendations(energy, settings, numberFormat('de')).map(
      ({ id, value }) => `${id}: ${value.replace(/\s/g, ' ')}`,
    );
  }

  it.each([
    ['charging for a positive battery power', plan(2500, 3000), ['mpc-charge: 2,50 kW']],
    ['discharging for a negative one', plan(-1500, 300), ['mpc-discharge: 1,50 kW']],
    ['own use when hardly any grid power is needed', plan(0, 0), ['mpc-self-consumption: 80%']],
    ['the cost of the day', plan(0, 900, 3.4), ['mpc-savings: 3,40 €']],
    ['nothing special for a quiet slot', plan(0, 900), ['balanced: 30,0 ct/kWh']],
  ])('suggests %s', async (_, result, expected) => {
    expect(await suggest(result)).toEqual(expected);
  });

  it('keeps working when the planner fails', async () => {
    const { mpcOptimizer: optimizer } = await import('../lib/mpc-optimizer');
    vi.spyOn(optimizer, 'optimizeDayAhead').mockImplementation(() => {
      throw new Error('no solution');
    });
    const { runMpcOptimization } = await import('../lib/optimizer');
    expect(runMpcOptimization(energy, settings)).toBeNull();
  });
});
