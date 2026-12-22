import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { controllerPipeline } from '../core/energy-controllers';
import { startControllerCommandBridge } from '../core/useControllerCommandBridge';
import { useEnergyStoreBase } from '../core/useEnergyStore';
import { DEMO_ENERGY_DATA } from '../lib/demo-data';
import { useDemoEnergyFeed } from '../lib/demo-energy-feed';
import { useAppStore } from '../store';

const initial = useAppStore.getState();
const energy = () => useAppStore.getState().energyData;

describe('demo energy feed', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    useAppStore.setState(initial, true);
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('gives every page changing values in simulation mode', () => {
    renderHook(() => useDemoEnergyFeed());
    const first = energy();
    expect(first.pvPower).toBeGreaterThan(0);
    act(() => vi.advanceTimersByTime(6_000));
    expect(energy()).not.toEqual(first);
  });

  it('neither changes the adapter model nor lets controllers run', () => {
    const { unified } = useEnergyStoreBase.getState();
    const run = vi.spyOn(controllerPipeline, 'run');
    const stopControllers = startControllerCommandBridge();
    const { unmount } = renderHook(() => useDemoEnergyFeed());
    act(() => vi.advanceTimersByTime(18_000));
    expect(useEnergyStoreBase.getState().unified).toBe(unified);
    expect(run).not.toHaveBeenCalled();

    unmount();
    act(() => vi.advanceTimersByTime(5_000));
    expect(run).toHaveBeenCalled();
    stopControllers();
  });

  it('removes its values when the backend turns out to be live', () => {
    renderHook(() => useDemoEnergyFeed());
    act(() => useAppStore.getState().setAdapterMode('live'));
    expect(energy()).toEqual(initial.energyData);
    act(() => vi.advanceTimersByTime(18_000));
    expect(energy()).toEqual(initial.energyData);
  });

  it('keeps real values and mixes no simulated ones into them', () => {
    renderHook(() => useDemoEnergyFeed());
    act(() => {
      useAppStore.getState().setEnergyData({ pvPower: 4_321, houseLoad: 987 });
      useAppStore.getState().setConnected(true);
    });
    act(() => vi.advanceTimersByTime(18_000));
    expect(energy()).toEqual({ ...initial.energyData, pvPower: 4_321, houseLoad: 987 });
  });

  it('gives way at once to values from another source, even in a hidden tab', () => {
    vi.spyOn(document, 'hidden', 'get').mockReturnValue(true);
    renderHook(() => useDemoEnergyFeed());
    act(() => useAppStore.getState().setEnergyData({ pvPower: 4_321 }));
    expect(energy()).toEqual({ ...initial.energyData, pvPower: 4_321 });
    expect(useAppStore.getState().lastUpdated).toBe(Date.now());
    act(() => vi.advanceTimersByTime(18_000));
    expect(energy()).toEqual({ ...initial.energyData, pvPower: 4_321 });
  });

  it('recognises values from another source that equal the simulated ones', () => {
    renderHook(() => useDemoEnergyFeed());
    const { pvPower } = energy();
    act(() => useAppStore.getState().setEnergyData({ pvPower }));
    expect(energy()).toEqual({ ...initial.energyData, pvPower });
    act(() => vi.advanceTimersByTime(18_000));
    expect(energy()).toEqual({ ...initial.energyData, pvPower });
  });

  it('keeps incoming values that equal simulated ones next to different ones', () => {
    renderHook(() => useDemoEnergyFeed());
    const { pvPower } = energy();
    act(() => useAppStore.getState().setEnergyData({ pvPower, houseLoad: 987 }));
    expect(energy()).toEqual({ ...initial.energyData, pvPower, houseLoad: 987 });
    expect(useAppStore.getState().setEnergyData).toBe(initial.setEnergyData);
  });

  it('shows every page a still picture when motion is reduced', () => {
    const { settings } = useAppStore.getState();
    useAppStore.setState({ settings: { ...settings, reducedMotion: true } });
    renderHook(() => useDemoEnergyFeed());
    expect(energy()).toEqual(DEMO_ENERGY_DATA);
    act(() => vi.advanceTimersByTime(18_000));
    expect(energy()).toEqual(DEMO_ENERGY_DATA);
  });
});
