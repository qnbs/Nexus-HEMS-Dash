import { useReducedMotion } from 'motion/react';
import { useEffect } from 'react';
import { useEnergyStoreBase } from '../core/useEnergyStore';
import { useAppStore } from '../store';
import type { EnergyData } from '../types';
import { resolveConnectionPresentation } from './adapter-mode';
import { DEMO_START_STEP, getDemoEnergy, hasEnergyFlow } from './demo-data';

/** A simulated day takes 24 minutes. Steps are longer than the 5 s announcement delay of the diagram. */
const STEP_INTERVAL_MS = 6_000;

let running = false;

/** Whether the app store currently holds simulated values. Controllers pause meanwhile. */
export function isDemoEnergyActive(): boolean {
  return running;
}

/**
 * Plays the simulated day into the app store, where every page reads its values.
 * It stops as soon as another source writes and leaves none of its own values behind.
 *
 * @param moving - `false` shows the first step as a still picture.
 * @returns a function that stops the demo and restores the previous values.
 */
export function startDemoEnergyFeed(moving = true): () => void {
  const before = useAppStore.getState();
  if (hasEnergyFlow(before.energyData)) return () => undefined;

  let step = DEMO_START_STEP;
  let written: EnergyData = getDemoEnergy(step);
  const write = (energyData: EnergyData): void => {
    written = energyData;
    useAppStore.setState({ energyData, lastUpdated: Date.now() });
  };
  running = true;
  write(written);

  const unsubscribe = useAppStore.subscribe(({ energyData }) => {
    if (energyData !== written) stop();
  });
  const timer = setInterval(() => {
    if (!moving || document.hidden) return;
    step += 1;
    write(getDemoEnergy(step));
  }, STEP_INTERVAL_MS);

  function stop(): void {
    if (!running) return;
    running = false;
    unsubscribe();
    clearInterval(timer);
    const { energyData } = useAppStore.getState();
    if (energyData === written) {
      useAppStore.setState({ energyData: before.energyData, lastUpdated: before.lastUpdated });
      return;
    }
    // Real values were merged over the simulated ones: take back what is still simulated.
    const cleaned = { ...energyData };
    for (const key of Object.keys(written) as (keyof EnergyData)[]) {
      if (cleaned[key] === written[key]) Object.assign(cleaned, { [key]: before.energyData[key] });
    }
    useAppStore.setState({ energyData: cleaned });
  }
  return stop;
}

/** Runs the demo while the app shows its simulation mode. Reduced motion keeps a still picture. */
export function useDemoEnergyFeed(): void {
  const connected = useAppStore((s) => s.connected);
  const adapterMode = useAppStore((s) => s.adapterMode);
  const reducedMotionSetting = useAppStore((s) => s.settings.reducedMotion);
  const reducedMotion = useReducedMotion() || reducedMotionSetting;
  const serverWsConnected = useEnergyStoreBase((s) => s.serverWsConnected);
  const active =
    resolveConnectionPresentation(connected, adapterMode, serverWsConnected) === 'simulation';

  useEffect(
    () => (active ? startDemoEnergyFeed(!reducedMotion) : undefined),
    [active, reducedMotion],
  );
}
