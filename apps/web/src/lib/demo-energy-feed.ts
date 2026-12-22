import { useReducedMotion } from 'motion/react';
import { useEffect } from 'react';
import { useEnergyStoreBase } from '../core/useEnergyStore';
import { useAppStore } from '../store';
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
 * The first write from another source ends it: the previous values return, then the write applies.
 *
 * @param moving - `false` shows the first step as a still picture.
 * @returns a function that stops the demo and restores the previous values.
 */
export function startDemoEnergyFeed(moving = true): () => void {
  const { energyData, lastUpdated, setEnergyData } = useAppStore.getState();
  if (hasEnergyFlow(energyData)) return () => undefined;

  let step = DEMO_START_STEP;
  const show = (): void => {
    useAppStore.setState({ energyData: getDemoEnergy(step), lastUpdated: Date.now() });
  };
  const timer = setInterval(() => {
    if (!moving || document.hidden) return;
    step += 1;
    show();
  }, STEP_INTERVAL_MS);

  const stop = (): void => {
    if (!running) return;
    running = false;
    clearInterval(timer);
    useAppStore.setState({ energyData, lastUpdated, setEnergyData });
  };

  running = true;
  useAppStore.setState({
    setEnergyData: (data) => {
      stop();
      setEnergyData(data);
    },
  });
  show();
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
