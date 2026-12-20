import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  dispatchOpenADRAggregateState,
  dispatchOpenADRHardwareActions,
  resetOpenADRHardwareDispatchState,
} from '../core/openadr-hardware-dispatch';

vi.mock('../core/hardware-command-dispatch', () => ({
  dispatchHardwareCommand: vi.fn().mockResolvedValue(true),
}));

import { dispatchHardwareCommand } from '../core/hardware-command-dispatch';

describe('openadr-hardware-dispatch (CID-003)', () => {
  beforeEach(() => {
    resetOpenADRHardwareDispatchState();
    vi.mocked(dispatchHardwareCommand).mockClear().mockResolvedValue(true);
  });

  it('tracks duplicate suppression per destination across both entrypoints', async () => {
    const first = await dispatchOpenADRAggregateState(
      { evMaxPowerW: 2000 },
      { evCharger: 'ocpp-21' },
    );
    const repeatSame = await dispatchOpenADRAggregateState(
      { evMaxPowerW: 2000 },
      { evCharger: 'ocpp-21' },
    );
    const switchTarget = await dispatchOpenADRHardwareActions(
      {
        id: 'evt-1',
        programId: 'prog-1',
        eventType: 'LOAD_CONTROL',
        evMaxPowerW: 2000,
        startTime: Date.now(),
        endTime: Date.now() + 60_000,
        status: 'active',
        optStatus: 'optIn',
      } as never,
      { evCharger: 'eebus' },
    );

    expect(first).toBe(1);
    expect(repeatSame).toBe(0);
    expect(switchTarget).toBe(1);
    expect(dispatchHardwareCommand).toHaveBeenCalledTimes(2);
    expect(dispatchHardwareCommand).toHaveBeenNthCalledWith(1, {
      type: 'SET_EV_POWER',
      value: 2000,
      targetAdapterId: 'ocpp-21',
    });
    expect(dispatchHardwareCommand).toHaveBeenNthCalledWith(2, {
      type: 'SET_EV_POWER',
      value: 2000,
      targetAdapterId: 'eebus',
    });
  });

  it('preserves empty explicit targetAdapterId for downstream validation', async () => {
    await dispatchOpenADRAggregateState({ evMaxPowerW: 3000 }, { evCharger: '' });
    expect(dispatchHardwareCommand).toHaveBeenCalledWith({
      type: 'SET_EV_POWER',
      value: 3000,
      targetAdapterId: '',
    });
  });

  it('invalidates cached controls when they leave the rebuilt aggregate so later events reapply them', async () => {
    const targets = { heatPump: 'eebus', evCharger: 'ocpp-21' };
    expect(await dispatchOpenADRAggregateState({ sgReady: 3, evMaxPowerW: 2000 }, targets)).toBe(2);

    // SG Ready event expires while EV limit changes
    expect(await dispatchOpenADRAggregateState({ evMaxPowerW: 1000 }, targets)).toBe(1);

    // New SG Ready event requests mode 3 again while EV limit stays at 1000
    vi.mocked(dispatchHardwareCommand).mockClear();
    expect(await dispatchOpenADRAggregateState({ sgReady: 3, evMaxPowerW: 1000 }, targets)).toBe(1);
    expect(dispatchHardwareCommand).toHaveBeenCalledTimes(1);
    expect(dispatchHardwareCommand).toHaveBeenCalledWith({
      type: 'SET_HEAT_PUMP_MODE',
      value: 3,
      targetAdapterId: 'eebus',
    });
  });
});
