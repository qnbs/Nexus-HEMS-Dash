import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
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
    vi.unstubAllEnvs();
  });

  it('gives every page changing values in simulation mode', () => {
    renderHook(() => useDemoEnergyFeed());
    const first = energy();
    expect(first.pvPower).toBeGreaterThan(0);
    act(() => vi.advanceTimersByTime(6_000));
    expect(energy()).not.toEqual(first);
  });

  it('does not touch the model that controllers read', () => {
    const unified = useEnergyStoreBase.getState().unified;
    renderHook(() => useDemoEnergyFeed());
    act(() => vi.advanceTimersByTime(18_000));
    expect(useEnergyStoreBase.getState().unified).toBe(unified);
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

  it('stops for values written by another source without a connection', () => {
    renderHook(() => useDemoEnergyFeed());
    act(() => useAppStore.getState().setEnergyData({ pvPower: 4_321 }));
    act(() => vi.advanceTimersByTime(18_000));
    expect(energy()).toEqual({ ...initial.energyData, pvPower: 4_321 });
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
