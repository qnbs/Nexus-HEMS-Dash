import { useReducedMotion } from 'motion/react';
import { useEffect } from 'react';
import { useEnergyStoreBase } from '../core/useEnergyStore';
import { useAppStore } from '../store';
import type { EnergyData } from '../types';
import { resolveConnectionPresentation } from './adapter-mode';
import { DEMO_START_STEP, getDemoEnergy, hasEnergyFlow } from './demo-data';

/** A simulated day takes 24 minutes. Steps are longer than the 5 s announcement delay of the diagram. */
const STEP_INTERVAL_MS = 6_000;

/**
 * Plays the simulated day into the app store, where every page reads its values.
 * It never overwrites values from another source and leaves none of its own behind.
 * Controllers read the unified adapter model instead, so simulated values trigger no commands.
 *
 * @param moving - `false` shows the first step as a still picture.
 * @returns a function that stops the demo and restores the previous values.
 */
export function startDemoEnergyFeed(moving = true): () => void {
  const before = useAppStore.getState();
  if (hasEnergyFlow(before.energyData)) return () => undefined;

  let step = DEMO_START_STEP;
  let written: EnergyData = getDemoEnergy(step);
  useAppStore.setState({ energyData: written, lastUpdated: Date.now() });

  const timer = setInterval(() => {
    if (useAppStore.getState().energyData !== written) {
      stop();
      return;
    }
    if (!moving || document.hidden) return;
    step += 1;
    written = getDemoEnergy(step);
    useAppStore.setState({ energyData: written, lastUpdated: Date.now() });
  }, STEP_INTERVAL_MS);

  function stop(): void {
    clearInterval(timer);
    const { energyData } = useAppStore.getState();
    if (energyData === written) {
      useAppStore.setState({ energyData: before.energyData, lastUpdated: before.lastUpdated });
      return;
    }
    // Real values were merged over the simulated ones: take back what is still simulated.
    const cleaned = { ...energyData };
    for (const key of Object.keys(written) as (keyof typeof before.energyData)[]) {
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
