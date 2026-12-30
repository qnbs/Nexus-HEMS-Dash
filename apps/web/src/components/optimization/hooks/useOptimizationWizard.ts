import { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useWizard } from '../../../components/ui/WizardStepper';
import type { AdapterCommand } from '../../../core/adapters/EnergyAdapter';
import { useEnergyContext } from '../../../core/EnergyContext';
import { useSafeCommand } from '../../../core/useSafeCommand';
import { BATTERY_FORCE_CHARGE_W } from '../../../lib/battery-control';
import { buildOptimizerRecommendations, runMpcOptimization } from '../../../lib/optimizer';
import {
  fetchTariffForecast,
  generatePredictiveRecommendation,
  type PredictiveRecommendation,
  type TariffForecast,
} from '../../../lib/predictive-ai';
import { useAppLocale, useNumberFormat } from '../../../lib/use-number-format';
import { useAppStoreShallow } from '../../../store';
import type { OptimizerRecommendation } from '../../../types';

/** A single point in the 24-hour tariff/renewable forecast chart series. */
export type ForecastPoint = { time: string; price: number; renewable: number };

/**
 * Number of wizard steps (Analyse → Suggestions → Confirm). Single source of
 * truth for both the `useWizard` bounds and the next-step clamp so navigation
 * limits can never drift apart.
 */
const WIZARD_STEP_COUNT = 3;

/** What "Apply" sends for each suggested action. Waiting needs no command. */
const ACTION_COMMAND: Record<PredictiveRecommendation['action'], AdapterCommand | null> = {
  charge_battery: { type: 'SET_BATTERY_POWER', value: BATTERY_FORCE_CHARGE_W },
  charge_ev: { type: 'START_CHARGING', value: true },
  preheat: { type: 'SET_HEAT_PUMP_MODE', value: 3 },
  wait: null,
};

/**
 * All state, side effects, and derived data for the OptimizationAI wizard.
 * The page component is a thin orchestrator that renders the values this hook
 * returns; keeping the logic here makes the analysis pipeline unit-testable and
 * the page a pure layout.
 */
export function useOptimizationWizard() {
  const { t } = useTranslation();
  const format = useNumberFormat();
  const locale = useAppLocale();
  const { data: energyData, connected } = useEnergyContext();
  const settings = useAppStoreShallow((s) => s.settings);
  const isDemo = !connected;

  const [wizardOpen, setWizardOpen] = useState(false);
  const [step, setStep] = useState(0);
  const [loading, setLoading] = useState(false);

  const [forecast, setForecast] = useState<TariffForecast[]>([]);
  const [recommendations, setRecommendations] = useState<OptimizerRecommendation[]>([]);
  const [aiRecommendation, setAiRecommendation] = useState<PredictiveRecommendation | null>(null);
  const command = aiRecommendation ? ACTION_COMMAND[aiRecommendation.action] : null;
  const { execute, ConfirmationDialog } = useSafeCommand();

  /** Counts the analyses, so an older one that finishes late changes nothing. */
  const latestRun = useRef(0);

  const wizard = useWizard(WIZARD_STEP_COUNT);

  // ── Step 1: Run analysis ───────────────────────────────────────────
  async function runAnalysis() {
    latestRun.current += 1;
    const run = latestRun.current;
    setLoading(true);
    setAiRecommendation(null);

    try {
      // Fetch tariff forecast (API key managed via encrypted Dexie store)
      const tariffData = await fetchTariffForecast(settings.tariffProvider, '');
      if (run !== latestRun.current) return;
      setForecast(tariffData);

      // Run MPC optimizer
      runMpcOptimization(energyData, settings);

      // Build rule-based + MPC recommendations
      const recs = buildOptimizerRecommendations(energyData, settings, format);
      setRecommendations(recs);

      // Generate predictive AI recommendation
      const aiRec = await generatePredictiveRecommendation(energyData, tariffData, settings);
      if (run !== latestRun.current) return;
      setAiRecommendation(aiRec);
    } catch {
      if (run !== latestRun.current) return;
      // Fall back to rule-based recommendations and clear any stale AI result
      // from a prior run so the wizard never shows a mismatched recommendation.
      setRecommendations(buildOptimizerRecommendations(energyData, settings, format));
      setAiRecommendation(null);
    } finally {
      if (run === latestRun.current) setLoading(false);
    }
  }

  // ── Wizard navigation ──────────────────────────────────────────────
  function handleStart() {
    setWizardOpen(true);
    setStep(0);
    void runAnalysis();
  }

  function handleNext() {
    if (wizard.isLastStep(step)) {
      // The safe command path asks for confirmation and reports the real outcome.
      if (command) execute(command);
      handleClose();
      return;
    }
    setStep((s) => Math.min(s + 1, WIZARD_STEP_COUNT - 1));
  }

  function handleBack() {
    setStep((s) => Math.max(s - 1, 0));
  }

  function handleClose() {
    setWizardOpen(false);
    setStep(0);
  }

  // ── Derived data ───────────────────────────────────────────────────
  const chartData = forecast.slice(0, 24).map((f) => ({
    time: f.timestamp.toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit' }),
    price: Math.round(f.pricePerKwh * 1000) / 10,
    renewable: Math.round(f.renewable),
  }));

  const hasData = energyData.pvPower > 0 || energyData.houseLoad > 0 || energyData.gridPower !== 0;

  return {
    t,
    energyData,
    isDemo,
    wizardOpen,
    step,
    setStep,
    loading,
    recommendations,
    aiRecommendation,
    command,
    ConfirmationDialog,
    wizard,
    chartData,
    hasData,
    handleStart,
    handleNext,
    handleBack,
    handleClose,
  };
}
