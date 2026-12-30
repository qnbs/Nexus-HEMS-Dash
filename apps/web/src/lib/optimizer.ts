import type { EnergyData, OptimizerRecommendation, StoredSettings } from '../types';
import type { OptimizationResult, TariffSlot } from './mpc-optimizer';
import {
  buildConstraints,
  generateLoadForecast,
  generatePVForecast,
  mpcOptimizer,
} from './mpc-optimizer';
import {
  evaluateEnergyRecommendations,
  type RuleRecommendation,
  reconcileRecommendations,
} from './recommendation-rules';
import type { NumberFormat } from './use-number-format';

// ─── MPC-enhanced optimization cache ────────────────────────────────

let lastMpcRun = 0;
let cachedMpcResult: OptimizationResult | null = null;
let lastSettingsHash = '';
const MPC_INTERVAL_MS = 15 * 60 * 1000; // Re-optimize every 15 min

/** Simple hash of settings fields that affect MPC optimization */
function settingsHash(s: StoredSettings): string {
  return `${s.pvPeakKw}-${s.batteryCapacityKWh}-${s.batteryMaxChargeKW}-${s.batteryMinSoC}-${s.maxGridImportKw}-${s.chargeThreshold}-${s.feedInTariffEurKWh}`;
}

/**
 * Run MPC day-ahead optimization (non-blocking, cached).
 * Runs in background at 15-min intervals and caches result.
 */
export function runMpcOptimization(
  energyData: EnergyData,
  settings: StoredSettings,
): OptimizationResult | null {
  const now = Date.now();
  const currentHash = settingsHash(settings);
  // Invalidate cache if settings changed
  if (currentHash !== lastSettingsHash) {
    cachedMpcResult = null;
    lastSettingsHash = currentHash;
  }
  if (cachedMpcResult && now - lastMpcRun < MPC_INTERVAL_MS) {
    return cachedMpcResult;
  }

  try {
    const pvPeakW = (settings.pvPeakKw ?? 10) * 1000;
    const baseLoadW = energyData.houseLoad || 500;
    const horizonSlots = 96; // 24h × 4 slots/h

    const pvForecast = generatePVForecast(horizonSlots, pvPeakW);
    const loadForecast = generateLoadForecast(horizonSlots, baseLoadW);
    const constraints = buildConstraints(energyData, settings);

    // Generate tariff slots from current price
    const tariff: TariffSlot[] = pvForecast.map((pv) => ({
      timestamp: pv.timestamp,
      priceEurKWh: energyData.priceCurrent ?? 0.3,
      co2GPerKWh: 400,
    }));

    const result = mpcOptimizer.optimizeDayAhead(pvForecast, loadForecast, tariff, constraints);

    cachedMpcResult = result;
    lastMpcRun = now;
    return result;
  } catch {
    return cachedMpcResult;
  }
}

/**
 * Get MPC recommendations for the current slot, if available.
 */
function getMpcRecommendations(format: NumberFormat): RuleRecommendation[] {
  if (!cachedMpcResult) return [];

  const recs: RuleRecommendation[] = [];
  const now = Date.now();

  // Find current slot
  const currentSlot = cachedMpcResult.schedule.find(
    (s) => s.start <= now && s.start + s.durationMin * 60_000 > now,
  );

  if (currentSlot) {
    if (currentSlot.batteryPowerW > 500) {
      recs.push({
        id: 'mpc-charge',
        device: 'battery',
        intent: 'charge',
        source: 'mpc',
        severity: 'positive',
        titleKey: 'optimizer.mpcBatteryCharge',
        descriptionKey: 'optimizer.mpcChargeDesc',
        value: format.power(currentSlot.batteryPowerW),
      });
    }

    if (currentSlot.batteryPowerW < -500) {
      recs.push({
        id: 'mpc-discharge',
        device: 'battery',
        intent: 'discharge',
        source: 'mpc',
        severity: 'warning',
        titleKey: 'optimizer.mpcBatteryDischarge',
        descriptionKey: 'optimizer.mpcDischargeDesc',
        value: format.power(Math.abs(currentSlot.batteryPowerW)),
      });
    }

    if (currentSlot.expectedGridW < 200) {
      recs.push({
        id: 'mpc-self-consumption',
        device: 'system',
        intent: 'hold',
        source: 'mpc',
        severity: 'positive',
        titleKey: 'optimizer.mpcSelfConsumption',
        descriptionKey: 'optimizer.mpcSelfConsumptionDesc',
        value: `${Math.round(cachedMpcResult.selfConsumptionRate * 100)}%`,
      });
    }
  }

  // Overall savings
  if (cachedMpcResult.totalCostEur > 0) {
    recs.push({
      id: 'mpc-savings',
      device: 'system',
      intent: 'hold',
      source: 'mpc',
      severity: 'neutral',
      titleKey: 'optimizer.mpcDayCost',
      descriptionKey: 'optimizer.mpcDayCostDesc',
      value: format.money(cachedMpcResult.totalCostEur),
    });
  }

  return recs;
}

// ─── Rule-based + MPC recommendations ───────────────────────────────

export function buildOptimizerRecommendations(
  energyData: EnergyData,
  settings: StoredSettings,
  format: NumberFormat,
): OptimizerRecommendation[] {
  const mpcRecs = getMpcRecommendations(format);
  const batteryMaxSoC = settings.systemConfig?.battery.maxSoCPercent;
  const ruleRecs = evaluateEnergyRecommendations(
    energyData,
    {
      chargeThreshold: settings.chargeThreshold,
      maxGridImportKw: settings.maxGridImportKw,
      ...(batteryMaxSoC !== undefined ? { batteryMaxSoC } : {}),
    },
    format,
  );

  return reconcileRecommendations(mpcRecs, ruleRecs);
}
