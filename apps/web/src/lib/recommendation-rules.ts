/**
 * Pure, DOM-free recommendation rules shared by the main thread (`optimizer.ts`)
 * and the AI Web Worker (`workers/ai-worker.ts`).
 *
 * Design invariants (#543):
 * - Decide first, then word it: own use before storing, storing before exporting,
 *   buying from the grid only when the tariff is low AND there is room.
 * - At most one recommendation per device; never two opposite recommendations
 *   (e.g. never "charge" together with "export" or "reduce_load").
 * - Advice only — nothing here sends a command to any device.
 */

import type { NumberFormat } from './number-format';

export type RecommendationDevice = 'grid' | 'battery' | 'ev' | 'heatPump' | 'system';

export type RecommendationIntent =
  | 'reduce_load'
  | 'charge'
  | 'discharge'
  | 'preheat'
  | 'export'
  | 'hold';

export type RecommendationSource = 'rule' | 'mpc';

export type PriceUnit = 'eur' | 'ct';

export interface RecommendationEnergyInput {
  pvPower: number;
  houseLoad: number;
  heatPumpPower: number;
  evPower: number;
  batteryPower: number;
  gridPower: number;
  batterySoC: number;
  priceCurrent: number;
  evSocPercent?: number;
  evDisabledBy14a?: boolean;
}

export interface RecommendationRuleSettings {
  chargeThreshold: number;
  maxGridImportKw: number;
  /** Maximum target battery SoC (%) for solar storage. Defaults to 95. */
  batteryMaxSoC?: number;
  /** Unit of `energyData.priceCurrent`. Defaults to `'eur'` (€/kWh). */
  priceUnit?: PriceUnit;
  /** Unit of `settings.chargeThreshold`. Defaults to `'eur'` (€/kWh). */
  thresholdUnit?: PriceUnit;
}

export interface RuleRecommendation {
  id: string;
  device: RecommendationDevice;
  intent: RecommendationIntent;
  source: RecommendationSource;
  severity: 'positive' | 'warning' | 'critical' | 'neutral';
  titleKey: string;
  descriptionKey: string;
  value: string;
}

const SOLAR_SURPLUS_MIN_W = 500;
const EV_SURPLUS_MIN_W = 1400;
const HEAT_PUMP_SURPLUS_MIN_W = 1200;
const EXPORT_SURPLUS_MIN_W = 1800;
const BATTERY_GRID_CHARGE_MAX_SOC = 80;
const DEFAULT_BATTERY_MAX_SOC = 95;
const EV_MAX_CHARGE_SOC = 90;
const HEAT_PUMP_SG_READY_MIN_SOC = 65;
const HEAT_PUMP_TARIFF_MARGIN_EUR = 0.03;
const ACTIVE_LOAD_W = 200;
const ACTIVE_EV_W = 500;

/** Convert a tariff price into €/kWh so comparisons always use one unit. */
export function toEurPerKwh(value: number, unit: PriceUnit = 'eur'): number {
  if (!Number.isFinite(value)) return Number.NaN;
  return unit === 'ct' ? value / 100 : value;
}

/**
 * Compare price against threshold in exact tenths of a cent (0.0001 €/kWh)
 * so IEEE 754 noise (e.g. `0.1 + 0.05` vs `0.15`) never misfires at the limit.
 */
export function isPriceAtOrBelowThreshold(
  price: number,
  threshold: number,
  priceUnit: PriceUnit = 'eur',
  thresholdUnit: PriceUnit = 'eur',
): boolean {
  const priceEur = toEurPerKwh(price, priceUnit);
  const thresholdEur = toEurPerKwh(threshold, thresholdUnit);
  if (!Number.isFinite(priceEur) || !Number.isFinite(thresholdEur)) return false;
  return Math.round(priceEur * 10_000) <= Math.round(thresholdEur * 10_000);
}

interface RuleContext {
  energyData: RecommendationEnergyInput;
  priceEur: number;
  thresholdEur: number;
  pvSurplusW: number;
  netExportableW: number;
  batteryHasSolarRoom: boolean;
  batteryHasGridRoom: boolean;
  evReadyToCharge: boolean;
  heatPumpIdle: boolean;
  format: NumberFormat;
}

/** Solar surplus regime: own use before storing, storing before exporting. */
function evaluateSolarSurplusRules(ctx: RuleContext): RuleRecommendation[] {
  const { energyData, pvSurplusW, netExportableW, format } = ctx;
  const recommendations: RuleRecommendation[] = [];

  if (ctx.evReadyToCharge && pvSurplusW >= EV_SURPLUS_MIN_W) {
    recommendations.push({
      id: 'ev-pv-surplus',
      device: 'ev',
      intent: 'charge',
      source: 'rule',
      severity: 'positive',
      titleKey: 'recommendations.evSurplusTitle',
      descriptionKey: 'recommendations.evSurplusDesc',
      value: format.power(pvSurplusW),
    });
  }

  if (
    ctx.heatPumpIdle &&
    pvSurplusW >= HEAT_PUMP_SURPLUS_MIN_W &&
    energyData.batterySoC > HEAT_PUMP_SG_READY_MIN_SOC
  ) {
    recommendations.push({
      id: 'sg-ready',
      device: 'heatPump',
      intent: 'preheat',
      source: 'rule',
      severity: 'warning',
      titleKey: 'recommendations.heatPumpSurplusTitle',
      descriptionKey: 'recommendations.heatPumpSurplusDesc',
      value: format.power(pvSurplusW),
    });
  }

  if (
    ctx.batteryHasSolarRoom &&
    energyData.batteryPower < ACTIVE_LOAD_W &&
    pvSurplusW >= SOLAR_SURPLUS_MIN_W
  ) {
    recommendations.push({
      id: 'battery-pv-charge',
      device: 'battery',
      intent: 'charge',
      source: 'rule',
      severity: 'positive',
      titleKey: 'recommendations.batterySurplusTitle',
      descriptionKey: 'recommendations.batterySurplusDesc',
      value: format.power(pvSurplusW),
    });
  }

  const hasOwnUseOrStorageAdvice = recommendations.some(
    (r) => r.intent === 'charge' || r.intent === 'preheat',
  );
  const hasExportableSurplus =
    netExportableW > EXPORT_SURPLUS_MIN_W ||
    (!ctx.batteryHasSolarRoom && pvSurplusW > EXPORT_SURPLUS_MIN_W);
  if (!hasOwnUseOrStorageAdvice && hasExportableSurplus) {
    recommendations.push({
      id: 'pv-export',
      device: 'grid',
      intent: 'export',
      source: 'rule',
      severity: 'positive',
      titleKey: 'recommendations.gridExportTitle',
      descriptionKey: 'recommendations.gridExportDesc',
      value: format.power(netExportableW > 0 ? netExportableW : pvSurplusW),
    });
  }

  return recommendations;
}

/** Grid-tariff regime: buy only when price is low AND the device has room. */
function evaluateGridTariffRules(ctx: RuleContext): RuleRecommendation[] {
  const { energyData, priceEur, thresholdEur, format } = ctx;
  const recommendations: RuleRecommendation[] = [];
  const lowTariff = isPriceAtOrBelowThreshold(priceEur, thresholdEur);

  if (lowTariff && ctx.batteryHasGridRoom) {
    recommendations.push({
      id: 'charge-window',
      device: 'battery',
      intent: 'charge',
      source: 'rule',
      severity: 'positive',
      titleKey: 'recommendations.batteryTariffTitle',
      descriptionKey: 'recommendations.batteryTariffDesc',
      value: format.price(priceEur),
    });
  }

  if (lowTariff && ctx.evReadyToCharge) {
    recommendations.push({
      id: 'ev-charge-window',
      device: 'ev',
      intent: 'charge',
      source: 'rule',
      severity: 'positive',
      titleKey: 'recommendations.evTariffTitle',
      descriptionKey: 'recommendations.evTariffDesc',
      value: format.price(priceEur),
    });
  }

  if (
    ctx.heatPumpIdle &&
    energyData.batterySoC > HEAT_PUMP_SG_READY_MIN_SOC &&
    isPriceAtOrBelowThreshold(priceEur, thresholdEur + HEAT_PUMP_TARIFF_MARGIN_EUR)
  ) {
    recommendations.push({
      id: 'sg-ready',
      device: 'heatPump',
      intent: 'preheat',
      source: 'rule',
      severity: 'warning',
      titleKey: 'recommendations.heatPumpTariffTitle',
      descriptionKey: 'recommendations.heatPumpTariffDesc',
      value: format.price(priceEur),
    });
  }

  return recommendations;
}

/**
 * Evaluate deterministic, contradiction-free recommendations from live or
 * simulated energy readings and user thresholds.
 */
export function evaluateEnergyRecommendations(
  energyData: RecommendationEnergyInput,
  settings: RecommendationRuleSettings,
  format: NumberFormat,
): RuleRecommendation[] {
  const priceEur = toEurPerKwh(energyData.priceCurrent, settings.priceUnit ?? 'eur');
  const thresholdEur = toEurPerKwh(settings.chargeThreshold, settings.thresholdUnit ?? 'eur');

  // 1. Grid safety first: never suggest adding load or exporting when over the import limit.
  if (energyData.gridPower / 1000 > settings.maxGridImportKw) {
    return [
      {
        id: 'grid-limit',
        device: 'grid',
        intent: 'reduce_load',
        source: 'rule',
        severity: 'critical',
        titleKey: 'recommendations.gridReduceTitle',
        descriptionKey: 'recommendations.gridReduceDesc',
        value: format.power(energyData.gridPower),
      },
    ];
  }

  const pvSurplusW = Math.max(
    0,
    energyData.pvPower - energyData.houseLoad - energyData.heatPumpPower - energyData.evPower,
  );
  // Positive batteryPower means charging; remaining exportable surplus excludes active battery charge.
  const netExportableW = Math.max(0, pvSurplusW - Math.max(0, energyData.batteryPower));
  const batteryMaxSoC = settings.batteryMaxSoC ?? DEFAULT_BATTERY_MAX_SOC;

  const ctx: RuleContext = {
    energyData,
    priceEur,
    thresholdEur,
    pvSurplusW,
    netExportableW,
    batteryHasSolarRoom: energyData.batterySoC < batteryMaxSoC,
    batteryHasGridRoom:
      energyData.batterySoC < Math.min(BATTERY_GRID_CHARGE_MAX_SOC, batteryMaxSoC),
    evReadyToCharge:
      energyData.evDisabledBy14a !== true &&
      energyData.evSocPercent !== undefined &&
      energyData.evSocPercent < EV_MAX_CHARGE_SOC &&
      energyData.evPower < ACTIVE_EV_W,
    heatPumpIdle: energyData.heatPumpPower < ACTIVE_LOAD_W,
    format,
  };

  // 2/3. Solar surplus regime vs grid-tariff regime (mutually exclusive).
  const hasSolarSurplus =
    pvSurplusW > SOLAR_SURPLUS_MIN_W || energyData.gridPower < -SOLAR_SURPLUS_MIN_W;
  const recommendations = hasSolarSurplus
    ? evaluateSolarSurplusRules(ctx)
    : evaluateGridTariffRules(ctx);

  // 4. Balanced fallback when no rule requires action.
  if (recommendations.length === 0) {
    return [
      {
        id: 'balanced',
        device: 'system',
        intent: 'hold',
        source: 'rule',
        severity: 'neutral',
        titleKey: 'recommendations.balancedTitle',
        descriptionKey: 'recommendations.balancedDesc',
        value: format.price(Number.isFinite(priceEur) ? priceEur : 0),
      },
    ];
  }

  return recommendations;
}

/**
 * Merge MPC schedule recommendations with rule-based recommendations while
 * enforcing all consistency invariants:
 * - Grid-limit overload suppresses charge/export recommendations.
 * - At most one recommendation per device (`grid`, `battery`, `ev`, `heatPump`).
 * - Never combine `charge` with `export` or `discharge`.
 * - Generic `balanced` fallback is omitted when concrete advice is present.
 */
export function reconcileRecommendations(
  mpcRecs: RuleRecommendation[],
  ruleRecs: RuleRecommendation[],
): RuleRecommendation[] {
  const hasGridLimit = ruleRecs.some((r) => r.intent === 'reduce_load');
  if (hasGridLimit) {
    return ruleRecs.filter((r) => r.intent === 'reduce_load');
  }

  const combined: RuleRecommendation[] = [];
  const usedDevices = new Set<RecommendationDevice>();

  const tryAdd = (rec: RuleRecommendation): void => {
    if (rec.device !== 'system' && usedDevices.has(rec.device)) return;
    if (rec.intent === 'export' && combined.some((r) => r.intent === 'charge')) return;
    if (rec.intent === 'charge' && combined.some((r) => r.intent === 'export')) return;
    if (rec.intent === 'discharge' && combined.some((r) => r.intent === 'charge')) return;
    if (rec.intent === 'charge' && combined.some((r) => r.intent === 'discharge')) return;
    combined.push(rec);
    if (rec.device !== 'system') {
      usedDevices.add(rec.device);
    }
  };

  for (const rec of mpcRecs) {
    tryAdd(rec);
  }
  for (const rec of ruleRecs) {
    if (rec.id === 'balanced' && combined.length > 0) continue;
    tryAdd(rec);
  }

  return combined;
}
