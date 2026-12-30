import { act, renderHook, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { useOptimizationWizard } from '../components/optimization/hooks/useOptimizationWizard';
import { BATTERY_FORCE_CHARGE_W } from '../lib/battery-control';

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));

const energy = vi.hoisted(() => ({
  data: { pvPower: 1000, houseLoad: 800, gridPower: 500, batterySoC: 50, priceCurrent: 0.3 },
  connected: true,
}));
vi.mock('../core/EnergyContext', () => ({
  useEnergyContext: () => energy,
}));

vi.mock('../store', () => ({
  useAppStoreShallow: (selector: (s: { settings: unknown }) => unknown) =>
    selector({ settings: { tariffProvider: 'awattar' } }),
}));

const buildRecs = vi.hoisted(() =>
  vi.fn(() => [
    { id: 'r1', severity: 'positive', titleKey: 'k1', descriptionKey: 'd1', value: '1 kW' },
  ]),
);
const runMpc = vi.hoisted(() => vi.fn());
vi.mock('../lib/optimizer', () => ({
  runMpcOptimization: runMpc,
  buildOptimizerRecommendations: buildRecs,
}));

const fetchForecast = vi.hoisted(() => vi.fn(async () => []));
const genRec = vi.hoisted(() => vi.fn(async (): Promise<{ action: string } | null> => null));
vi.mock('../lib/predictive-ai', () => ({
  fetchTariffForecast: fetchForecast,
  generatePredictiveRecommendation: genRec,
}));

const execute = vi.hoisted(() => vi.fn());
vi.mock('../core/useSafeCommand', () => ({
  useSafeCommand: () => ({ execute, ConfirmationDialog: () => null }),
}));

vi.mock('../components/ui/WizardStepper', () => ({
  useWizard: () => ({
    isLastStep: (s: number) => s === 2,
    canGoBack: (s: number) => s > 0,
  }),
}));

describe('useOptimizationWizard', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    energy.connected = true;
  });

  it('starts closed on step 0 with demo derived from connection', () => {
    energy.connected = false;
    const { result } = renderHook(() => useOptimizationWizard());
    expect(result.current.wizardOpen).toBe(false);
    expect(result.current.step).toBe(0);
    expect(result.current.isDemo).toBe(true);
    expect(result.current.hasData).toBe(true); // pvPower > 0
  });

  it('handleStart opens the wizard and runs the analysis pipeline', async () => {
    const { result } = renderHook(() => useOptimizationWizard());
    await act(async () => {
      result.current.handleStart();
    });
    expect(result.current.wizardOpen).toBe(true);
    expect(fetchForecast).toHaveBeenCalledWith('awattar', '');
    expect(runMpc).toHaveBeenCalled();
    await waitFor(() => expect(result.current.recommendations).toHaveLength(1));
    expect(result.current.loading).toBe(false);
  });

  it('falls back to rule-based recommendations when the forecast fetch throws', async () => {
    fetchForecast.mockRejectedValueOnce(new Error('network'));
    const { result } = renderHook(() => useOptimizationWizard());
    await act(async () => {
      result.current.handleStart();
    });
    await waitFor(() => expect(result.current.recommendations).toHaveLength(1));
    expect(buildRecs).toHaveBeenCalled();
  });

  it('navigates forward and back within bounds', () => {
    const { result } = renderHook(() => useOptimizationWizard());
    act(() => result.current.handleNext());
    expect(result.current.step).toBe(1);
    act(() => result.current.handleNext());
    expect(result.current.step).toBe(2);
    act(() => result.current.handleBack());
    expect(result.current.step).toBe(1);
  });

  it.each([
    ['charge_battery', { type: 'SET_BATTERY_POWER', value: BATTERY_FORCE_CHARGE_W }],
    ['charge_ev', { type: 'START_CHARGING', value: true }],
    ['preheat', { type: 'SET_HEAT_PUMP_MODE', value: 3 }],
  ])('apply sends the suggested action %s through the safe command path', async (action, command) => {
    genRec.mockResolvedValueOnce({ action });
    const { result } = renderHook(() => useOptimizationWizard());
    await act(async () => result.current.handleStart());
    act(() => result.current.handleNext());
    act(() => result.current.handleNext());
    expect(execute).not.toHaveBeenCalled();
    act(() => result.current.handleNext());
    expect(execute).toHaveBeenCalledExactlyOnceWith(command);
    expect(result.current.wizardOpen).toBe(false);
  });

  it.each([
    { action: 'wait' },
    null,
  ])('sends nothing when there is nothing to do (%o)', async (rec) => {
    genRec.mockResolvedValueOnce(rec);
    const { result } = renderHook(() => useOptimizationWizard());
    await act(async () => result.current.handleStart());
    expect(result.current.command).toBeNull();
    act(() => result.current.handleNext());
    act(() => result.current.handleNext());
    act(() => result.current.handleNext());
    expect(execute).not.toHaveBeenCalled();
    expect(result.current.wizardOpen).toBe(false);
  });

  it('keeps the latest analysis when an older one finishes later', async () => {
    let finishFirst: (rec: { action: string }) => void = () => {};
    let finishSecond: (rec: { action: string }) => void = () => {};
    genRec
      .mockImplementationOnce(() => new Promise((resolve) => (finishFirst = resolve)))
      .mockImplementationOnce(() => new Promise((resolve) => (finishSecond = resolve)));
    const { result } = renderHook(() => useOptimizationWizard());
    await act(async () => result.current.handleStart());
    act(() => result.current.handleClose());
    await act(async () => result.current.handleStart());

    await act(async () => finishFirst({ action: 'charge_battery' }));
    expect(result.current.command).toBeNull();
    expect(result.current.loading).toBe(true);

    await act(async () => finishSecond({ action: 'charge_ev' }));
    expect(result.current.command).toEqual({ type: 'START_CHARGING', value: true });
    expect(result.current.loading).toBe(false);
  });

  it('handleClose resets the wizard', async () => {
    const { result } = renderHook(() => useOptimizationWizard());
    act(() => result.current.handleStart());
    // Flush the async runAnalysis promise fired by handleStart so it resolves
    // inside act() rather than after the test (avoids act() warnings / bleed).
    await act(async () => {});
    act(() => result.current.handleClose());
    expect(result.current.wizardOpen).toBe(false);
    expect(result.current.step).toBe(0);
  });
});
