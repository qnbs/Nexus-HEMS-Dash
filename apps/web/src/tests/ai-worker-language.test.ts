import { expect, it, vi } from 'vitest';
import type { AIWorkerAPI } from '../workers/worker-types';

const { expose } = vi.hoisted(() => ({ expose: vi.fn() }));
vi.mock('comlink', () => ({ expose }));

it('writes the values of the suggestions in the language of the app', async () => {
  await import('../workers/ai-worker');
  const { computeRecommendations } = expose.mock.calls[0]?.[0] as AIWorkerAPI;
  const energy = {
    pvPower: 0,
    houseLoad: 500,
    heatPumpPower: 0,
    evPower: 0,
    gridPower: 12_500,
    batterySoC: 20,
    priceCurrent: 0.15,
  } as Parameters<AIWorkerAPI['computeRecommendations']>[0];
  const values = async (language: string) =>
    (
      await computeRecommendations(energy, { chargeThreshold: 0.2, maxGridImportKw: 10, language })
    ).map(({ value }) => value);

  expect(await values('de')).toEqual(['15,0 ct/kWh', '12,5 kW']);
  expect(await values('en')).toEqual(['15.0 ct/kWh', '12.5 kW']);
});
