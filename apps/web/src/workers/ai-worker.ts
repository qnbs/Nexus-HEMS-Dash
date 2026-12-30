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
import { evaluateEnergyRecommendations } from '../lib/recommendation-rules';
import type {
  AIWorkerAPI,
  EnergyDataFull,
  ForecastSummary,
  OptimizerRecommendation,
  OptimizerSettings,
  PricePoint,
} from './worker-types';

// ─── Optimizer (single source of truth in src/lib/recommendation-rules.ts) ───

function computeRecommendations(
  energyData: EnergyDataFull,
  settings: OptimizerSettings,
): OptimizerRecommendation[] {
  return evaluateEnergyRecommendations(
    energyData,
    {
      chargeThreshold: settings.chargeThreshold,
      maxGridImportKw: settings.maxGridImportKw,
      ...(settings.batteryMaxSoC !== undefined ? { batteryMaxSoC: settings.batteryMaxSoC } : {}),
    },
    numberFormat(settings.language),
  );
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
