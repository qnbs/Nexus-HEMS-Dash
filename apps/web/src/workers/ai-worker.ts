/**
 * ai-worker.ts — Off-main-thread AI & optimization computation.
 *
 * Offloads CPU-intensive tasks from the main thread:
 *   - Optimizer recommendations (rule-based, per-tick)
 *   - Price history generation (48-point arrays)
 *   - Forecast analysis (min/max/avg/trend over large arrays)
 *
 * With 10+ devices these computations cause visible jank on mobile.
 * Running them in a dedicated worker keeps the UI thread free for
 * 60 fps animations and D3 rendering.
 *
 * Uses Comlink for type-safe RPC.
 */

import * as Comlink from 'comlink';
import { numberFormat } from '../lib/number-format';
import type {
  AIWorkerAPI,
  EnergyDataFull,
  ForecastSummary,
  OptimizerRecommendation,
  OptimizerSettings,
  PricePoint,
} from './worker-types';

// ─── Optimizer (ported from src/lib/optimizer.ts) ────────────────────

function computeRecommendations(
  energyData: EnergyDataFull,
  settings: OptimizerSettings,
): OptimizerRecommendation[] {
  const recommendations: OptimizerRecommendation[] = [];
  const { num, price } = numberFormat(settings.language);
  const pvSurplus = Math.max(
    0,
    energyData.pvPower - energyData.houseLoad - energyData.heatPumpPower - energyData.evPower,
  );

  if (energyData.priceCurrent <= settings.chargeThreshold) {
    recommendations.push({
      id: 'charge-window',
      severity: 'positive',
      titleKey: 'ai.batteryStrategy',
      descriptionKey: 'ai.statusCharge',
      value: price(energyData.priceCurrent),
    });
  }

  if (pvSurplus > 1800) {
    recommendations.push({
      id: 'pv-surplus',
      severity: 'positive',
      titleKey: 'ai.evStrategy',
      descriptionKey: 'ai.statusOptimal',
      value: `${Math.round(pvSurplus)} W`,
    });
  }

  if (energyData.batterySoC > 65 && energyData.priceCurrent < settings.chargeThreshold + 0.03) {
    recommendations.push({
      id: 'sg-ready',
      severity: 'warning',
      titleKey: 'ai.heatPumpStrategy',
      descriptionKey: 'ai.statusHeatPump',
      value: 'SG Ready',
    });
  }

  if (energyData.gridPower / 1000 > settings.maxGridImportKw) {
    recommendations.push({
      id: 'grid-limit',
      severity: 'critical',
      titleKey: 'ai.nextBestAction',
      descriptionKey: 'ai.statusCaution',
      value: `${num(energyData.gridPower / 1000, 1)} kW`,
    });
  }

  if (recommendations.length === 0) {
    recommendations.push({
      id: 'balanced',
      severity: 'neutral',
      titleKey: 'ai.forecast',
      descriptionKey: 'dashboard.refreshed',
      value: price(energyData.priceCurrent),
    });
  }

  return recommendations;
}

// ─── Price History (ported from src/lib/predictive-ai.ts) ────────────

function computePriceHistory(hours: number): PricePoint[] {
  const now = Date.now();
  return Array.from({ length: hours }, (_, i) => ({
    timestamp: now + i * 3600000,
    price: 0.15 + Math.sin(i / 4) * 0.08 + Math.random() * 0.03,
  }));
}

// ─── Forecast Analysis (ported from src/lib/predictive-ai.ts) ────────

function computeForecast(prices: PricePoint[]): ForecastSummary {
  const values = prices.map((p) => p.price);
  const min = Math.min(...values);
  const max = Math.max(...values);
  const avg = values.reduce((a, b) => a + b, 0) / (values.length || 1);

  const half = Math.floor(values.length / 2);
  const first = values.slice(0, half);
  const second = values.slice(half);
  const firstAvg = first.reduce((a, b) => a + b, 0) / (first.length || 1);
  const secondAvg = second.reduce((a, b) => a + b, 0) / (second.length || 1);
  const trend: ForecastSummary['trend'] =
    secondAvg > firstAvg * 1.05 ? 'rising' : secondAvg < firstAvg * 0.95 ? 'falling' : 'stable';

  return { min, max, avg, trend };
}

// ─── Comlink-exposed API ─────────────────────────────────────────────

const api: AIWorkerAPI = {
  computeRecommendations,
  computePriceHistory,
  computeForecast,
};

Comlink.expose(api);
