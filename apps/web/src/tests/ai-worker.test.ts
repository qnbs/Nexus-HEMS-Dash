import { beforeAll, describe, expect, it, vi } from 'vitest';
import type { AIWorkerAPI, EnergyDataFull } from '../workers/worker-types';

const { expose } = vi.hoisted(() => ({ expose: vi.fn() }));
vi.mock('comlink', () => ({ expose }));

let api: AIWorkerAPI;
beforeAll(async () => {
  await import('../workers/ai-worker');
  api = expose.mock.calls[0]?.[0] as AIWorkerAPI;
});

const calm = {
  pvPower: 0,
  houseLoad: 500,
  heatPumpPower: 0,
  evPower: 0,
  gridPower: 500,
  batterySoC: 20,
  priceCurrent: 0.3,
} as EnergyDataFull;

const recommend = (energy: Partial<EnergyDataFull>, language = 'de') =>
  api.computeRecommendations(
    { ...calm, ...energy },
    { chargeThreshold: 0.2, maxGridImportKw: 10, language },
  );

describe('suggestions', () => {
  it('writes the values in the language of the app', () => {
    const energy = { priceCurrent: 0.15, gridPower: 12_500 };
    expect(recommend(energy, 'de').map(({ value }) => value)).toEqual(['15,0 ct/kWh', '12,50 kW']);
    expect(recommend(energy, 'en').map(({ value }) => value)).toEqual(['15.0 ct/kWh', '12.50 kW']);
  });

  it.each([
    ['cheap electricity', { priceCurrent: 0.15 }, ['charge-window']],
    ['a lot of solar power', { pvPower: 5000 }, ['pv-surplus']],
    ['a full battery at a fair price', { batterySoC: 80, priceCurrent: 0.22 }, ['sg-ready']],
    ['too much power from the grid', { gridPower: 12_500 }, ['grid-limit']],
    ['nothing special', {}, ['balanced']],
  ])('answers to %s', (_, energy, ids) => {
    expect(recommend(energy).map(({ id }) => id)).toEqual(ids);
  });
});

describe('forecast', () => {
  it.each([
    ['rising', [0.1, 0.1, 0.2, 0.2]],
    ['falling', [0.2, 0.2, 0.1, 0.1]],
    ['stable', [0.2, 0.2, 0.2, 0.2]],
  ] as const)('sees a %s price', (trend, prices) => {
    const forecast = api.computeForecast(
      prices.map((price, hour) => ({ timestamp: hour * 3_600_000, price })),
    );
    expect(forecast.trend).toBe(trend);
    expect(forecast.min).toBe(Math.min(...prices));
    expect(forecast.max).toBe(Math.max(...prices));
  });

  it('gives one price per hour', () => {
    const [first, second, ...rest] = api.computePriceHistory(48);
    expect(rest).toHaveLength(46);
    expect(second!.timestamp - first!.timestamp).toBe(3_600_000);
  });
});
