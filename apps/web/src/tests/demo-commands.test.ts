import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AdapterCommand } from '../core/adapters/EnergyAdapter';
import { dispatchAdapterCommand } from '../core/useEnergyStore';
import { setRuntimeBackendAdapterMode, setRuntimeBackendReadOnly } from '../lib/adapter-mode';
import { nexusDb } from '../lib/db';
import { createControlledDemo, DEMO_START_STEP, getDemoEnergy } from '../lib/demo-data';
import { startDemoEnergyFeed } from '../lib/demo-energy-feed';
import { SG_READY_POWER_W } from '../lib/sg-ready';
import { useAppStore } from '../store';

const STEP_MS = 6_000;
const initial = useAppStore.getState();
const energy = () => useAppStore.getState().energyData;
const send = (type: AdapterCommand['type'], value: AdapterCommand['value']) =>
  dispatchAdapterCommand({ type, value });
const balance = () => {
  const d = energy();
  return d.pvPower + d.gridPower - d.batteryPower - d.houseLoad - d.heatPumpPower - d.evPower;
};

describe('commands in the demo', () => {
  let stop: () => void;
  const audit = vi.fn();

  beforeEach(() => {
    vi.useFakeTimers();
    useAppStore.setState(initial, true);
    vi.spyOn(nexusDb, 'table').mockReturnValue({
      add: audit,
      count: () => Promise.resolve(0),
    } as unknown as ReturnType<typeof nexusDb.table>);
    audit.mockReset();
    stop = startDemoEnergyFeed();
  });

  afterEach(() => {
    stop();
    setRuntimeBackendAdapterMode('unknown');
    setRuntimeBackendReadOnly(false);
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('charge the simulated battery at once and keep the energy flow balanced', async () => {
    const before = energy().batterySoC;
    await expect(send('SET_BATTERY_POWER', 3_000)).resolves.toEqual({ accepted: true });
    expect(energy().batteryPower).toBe(3_000);
    expect(balance()).toBe(0);
    vi.advanceTimersByTime(3 * STEP_MS);
    expect(energy().batteryPower).toBe(3_000);
    expect(energy().batterySoC).toBeGreaterThan(before);
    expect(balance()).toBe(0);
  });

  it('discharge the battery with a negative value', async () => {
    const before = energy().batterySoC;
    await send('SET_BATTERY_POWER', -2_000);
    vi.advanceTimersByTime(STEP_MS);
    expect(energy().batteryPower).toBe(-2_000);
    expect(energy().batterySoC).toBeLessThan(before);
  });

  it('never charge the battery above 100 %', async () => {
    await send('SET_BATTERY_POWER', 25_000);
    vi.advanceTimersByTime(60 * STEP_MS);
    expect(energy().batterySoC).toBe(100);
    expect(energy().batteryPower).toBe(0);
  });

  it('return the battery to automatic mode with 0', async () => {
    const automatic = energy().batteryPower;
    await send('SET_BATTERY_POWER', 3_000);
    await send('SET_BATTERY_POWER', 0);
    expect(energy().batteryPower).toBe(automatic);
  });

  it('switch the car and the heat pump', async () => {
    await send('STOP_CHARGING', true);
    expect(energy().evPower).toBe(0);
    await send('START_CHARGING', true);
    expect(energy().evPower).toBeGreaterThan(3_000);
    await send('SET_EV_POWER', 7_400);
    expect(energy().evPower).toBe(7_400);
    await send('SET_HEAT_PUMP_MODE', 1);
    const blocked = energy().heatPumpPower;
    await send('SET_HEAT_PUMP_MODE', 4);
    expect(energy().heatPumpPower).toBeGreaterThan(blocked);
    expect(balance()).toBe(0);
  });

  it('show the same heat pump power as the mode selector', async () => {
    for (const mode of ['1', '2', '3', '4'] as const) {
      await send('SET_HEAT_PUMP_MODE', Number(mode));
      expect(energy().heatPumpPower).toBe(SG_READY_POWER_W[mode]);
    }
  });

  it.each([
    ['KNX_TOGGLE_LIGHTS', true],
    ['KNX_TOGGLE_WINDOW', true],
    ['KNX_SET_TEMPERATURE', 19],
  ] as const)('refuse %s, because no view shows the result', async (type, value) => {
    await expect(send(type, value)).resolves.toMatchObject({ accepted: false });
  });

  it('are written to the audit trail as simulated', async () => {
    await send('SET_BATTERY_POWER', 3_000);
    expect(audit).toHaveBeenCalledOnce();
    expect(audit).toHaveBeenCalledWith(
      expect.objectContaining({
        commandType: 'SET_BATTERY_POWER',
        value: 3_000,
        status: 'executed',
        adapterId: 'demo',
      }),
    );
  });

  it('are refused when the demo cannot show them, when invalid and in read-only mode', async () => {
    const before = energy();
    await expect(send('SET_GRID_LIMIT', 4_200)).resolves.toMatchObject({ accepted: false });
    await expect(send('SET_BATTERY_POWER', 99_000)).resolves.toMatchObject({ accepted: false });
    setRuntimeBackendReadOnly(true);
    await expect(send('SET_BATTERY_POWER', 3_000)).resolves.toMatchObject({ accepted: false });
    expect(energy()).toEqual(before);
    expect(audit).not.toHaveBeenCalledWith(expect.objectContaining({ status: 'executed' }));
  });

  it('never reach the demo when real hardware is active or an adapter is named', async () => {
    const before = energy();
    await expect(
      dispatchAdapterCommand({ type: 'SET_EV_POWER', value: 0, targetAdapterId: 'ocpp-21' }),
    ).resolves.toMatchObject({ reason: 'target_disconnected' });
    setRuntimeBackendAdapterMode('live');
    await expect(send('SET_EV_POWER', 0)).resolves.toMatchObject({ accepted: false });
    expect(energy()).toEqual(before);
  });

  it('follow the prepared day while nothing is changed', () => {
    const demo = createControlledDemo(DEMO_START_STEP);
    for (let step = DEMO_START_STEP + 1; step < DEMO_START_STEP + 100; step += 1) {
      const shown = demo.advance();
      const prepared = getDemoEnergy(step);
      expect(shown.evPower).toBe(prepared.evPower);
      expect(Math.abs(shown.batterySoC - prepared.batterySoC)).toBeLessThan(0.2);
    }
  });

  it('are refused again once the demo has ended', async () => {
    stop();
    await expect(send('SET_EV_POWER', 0)).resolves.toMatchObject({
      accepted: false,
      reason: 'no_connected_adapter',
    });
  });
});
