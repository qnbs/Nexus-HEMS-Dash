import { expect, it, vi } from 'vitest';
import type { SankeyWorkerAPI } from '../workers/worker-types';

const worker = vi.hoisted(() => ({ api: undefined as SankeyWorkerAPI | undefined }));
vi.mock('comlink', () => ({
  expose: (api: SankeyWorkerAPI) => {
    worker.api = api;
  },
}));

import '../workers/sankey-worker';

/** Source and target of every flow that touches the battery. */
function batteryFlows(pvPower: number, houseLoad: number, batteryPower: number): string[] {
  const graph = worker.api?.computeSankeyGraph({
    data: { pvPower, houseLoad, batteryPower, gridPower: 0, heatPumpPower: 0, evPower: 0 },
    width: 800,
    height: 400,
  } as Parameters<SankeyWorkerAPI['computeSankeyGraph']>[0]);
  return (graph?.links ?? [])
    .map((link) => `${link.sourceId}>${link.targetId}`)
    .filter((flow) => flow.includes('battery'));
}

it('draws a positive battery power into the battery and a negative one out of it', () => {
  expect(batteryFlows(2000, 500, 1500)).toEqual(['pv>battery']);
  expect(batteryFlows(0, 500, -500)).toEqual(['battery>house']);
});
