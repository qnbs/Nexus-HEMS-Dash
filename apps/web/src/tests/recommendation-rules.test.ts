import * as fc from 'fast-check';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { DEMO_ENERGY_DATA, getDemoEnergy } from '../lib/demo-data';
import { buildOptimizerRecommendations } from '../lib/optimizer';
import {
  evaluateEnergyRecommendations,
  isPriceAtOrBelowThreshold,
  reconcileRecommendations,
} from '../lib/recommendation-rules';
import { numberFormat } from '../lib/use-number-format';
import { de } from '../locales/de';
import { en } from '../locales/en';
import type { EnergyData, OptimizerRecommendation, StoredSettings } from '../types';
import { SYSTEM_PRESETS } from '../types';
import type { AIWorkerAPI } from '../workers/worker-types';

const { expose } = vi.hoisted(() => ({ expose: vi.fn() }));
vi.mock('comlink', () => ({ expose }));

let workerApi: AIWorkerAPI;
beforeAll(async () => {
  await import('../workers/ai-worker');
  workerApi = expose.mock.calls[0]?.[0] as AIWorkerAPI;
});

const formatEn = numberFormat('en');
const formatDe = numberFormat('de');

const baseSettings: StoredSettings = {
  chargeThreshold: 0.15,
  maxGridImportKw: 10,
  gatewayType: 'cerbo-gx',
  systemConfig: SYSTEM_PRESETS['victron-3mp2-standard'],
  victronIp: '192.168.1.100',
  knxIp: '192.168.1.50',
  wsPort: 3000,
  refreshRateMs: 2000,
  tariffProvider: 'tibber',
  tariffRegion: 'DE',
  dynamicGridFees: true,
  gridOperatorName: '',
  mtls: false,
  telemetryDisabled: false,
  twoFactor: true,
  influxUrl: '',
  influxToken: '',
  historyDays: 30,
  location: { lat: 53.5511, lon: 9.9937 },
  gridPriceAvg: 0.25,
  animations: true,
  compactMode: false,
  glowEffects: true,
  units: 'metric',
  dateFormat: 'dd.mm.yyyy',
  currency: 'eur',
  mqttAutoDiscovery: true,
  fontScale: 1.0,
  reducedMotion: false,
  highContrast: false,
  pushNotifications: true,
  priceAlerts: true,
  batteryAlerts: true,
  gridAlerts: false,
  updateNotifications: true,
  batteryAlertThreshold: 15,
  priceAlertThreshold: 0.1,
  quietHoursEnabled: false,
  quietHoursStart: '22:00',
  quietHoursEnd: '07:00',
  feedInTariff: 0.082,
  gridOperator: '',
  monthlyBudget: 80,
  pvPeakKw: 10,
  batteryCapacityKWh: 10,
  batteryMaxChargeKW: 5,
  batteryMinSoC: 10,
  evMaxPowerKW: 11,
  heatPumpPowerKW: 6,
  feedInTariffEurKWh: 0.082,
  dashboardRefreshSec: 5,
  sidebarPosition: 'left',
  debugMode: false,
  experimentalFeatures: false,
  performanceMode: false,
  autoBackup: false,
  keyboardShortcuts: true,
};

function resolveTranslation(tree: Record<string, unknown>, key: string): string {
  const parts = key.split('.');
  let current: unknown = tree;
  for (const part of parts) {
    if (typeof current !== 'object' || current === null) return '';
    current = (current as Record<string, unknown>)[part];
  }
  return typeof current === 'string' ? current : '';
}

function classifiesAsCharge(rec: OptimizerRecommendation): boolean {
  if (rec.intent !== undefined) return rec.intent === 'charge';
  const title = resolveTranslation(en, rec.titleKey).toLowerCase();
  const desc = resolveTranslation(en, rec.descriptionKey).toLowerCase();
  return rec.id.includes('charge') || title.includes('charge') || desc.includes('charge battery');
}

function classifiesAsExport(rec: OptimizerRecommendation): boolean {
  if (rec.intent !== undefined) return rec.intent === 'export';
  const title = resolveTranslation(en, rec.titleKey).toLowerCase();
  const desc = resolveTranslation(en, rec.descriptionKey).toLowerCase();
  return rec.id.includes('export') || title.includes('export') || desc.includes('sell surplus');
}

describe('Recommendation consistency and safety invariants (#543)', () => {
  it('never contradicts itself on the live demo start state (DEMO_ENERGY_DATA)', () => {
    const recs = buildOptimizerRecommendations(DEMO_ENERGY_DATA, baseSettings, formatEn);
    const hasCharge = recs.some(classifiesAsCharge);
    const hasExport = recs.some(classifiesAsExport);

    expect(hasCharge && hasExport).toBe(false);

    // Title and description must not mismatch (e.g. EV title with grid export copy)
    for (const rec of recs) {
      const titleEn = resolveTranslation(en, rec.titleKey);
      const descEn = resolveTranslation(en, rec.descriptionKey);
      const titleDe = resolveTranslation(de, rec.titleKey);
      const descDe = resolveTranslation(de, rec.descriptionKey);
      expect(titleEn.length).toBeGreaterThan(0);
      expect(descEn.length).toBeGreaterThan(0);
      expect(titleDe.length).toBeGreaterThan(0);
      expect(descDe.length).toBeGreaterThan(0);
      if (rec.intent === 'export') {
        expect(titleEn.toLowerCase()).toContain('grid');
        expect(titleDe.toLowerCase()).toContain('netz');
      }
      if (rec.device === 'ev') {
        expect(titleEn.toLowerCase()).toContain('ev');
        expect(titleDe.toLowerCase()).toContain('e-auto');
        expect(descEn.toLowerCase()).not.toContain('sell surplus');
      }
    }
  });

  it('never produces contradicting advice across all 240 steps of the simulated demo day', () => {
    for (let step = 0; step < 240; step++) {
      const data = getDemoEnergy(step);
      const recs = buildOptimizerRecommendations(data, baseSettings, formatDe);
      expect(recs.length).toBeGreaterThan(0);
      const hasCharge = recs.some(classifiesAsCharge);
      const hasExport = recs.some(classifiesAsExport);
      expect(hasCharge && hasExport).toBe(false);
    }
  });

  it('does not advise buying from grid when battery is nearly full (>= 80%)', () => {
    const fullBatteryLowTariff: EnergyData = {
      pvPower: 0,
      houseLoad: 800,
      heatPumpPower: 0,
      evPower: 0,
      batteryPower: 0,
      gridPower: 800,
      batterySoC: 88,
      gridVoltage: 230,
      batteryVoltage: 53,
      pvYieldToday: 12,
      priceCurrent: 0.12,
    };
    const recs = buildOptimizerRecommendations(fullBatteryLowTariff, baseSettings, formatEn);
    expect(recs.some(classifiesAsCharge)).toBe(false);
  });

  it('does not advise EV charging when no car is present or §14a blocks charging', () => {
    const noCarLowTariff: EnergyData = {
      pvPower: 5000,
      houseLoad: 500,
      heatPumpPower: 0,
      evPower: 0,
      batteryPower: 0,
      gridPower: -4500,
      batterySoC: 96,
      gridVoltage: 230,
      batteryVoltage: 53,
      pvYieldToday: 15,
      priceCurrent: 0.12,
    };
    const recs = buildOptimizerRecommendations(noCarLowTariff, baseSettings, formatEn);
    for (const rec of recs) {
      const titleEn = resolveTranslation(en, rec.titleKey).toLowerCase();
      expect(titleEn).not.toContain('ev');
    }

    const blockedEv: EnergyData = {
      ...noCarLowTariff,
      evSocPercent: 40,
      evDisabledBy14a: true,
    };
    const blockedRecs = buildOptimizerRecommendations(blockedEv, baseSettings, formatEn);
    for (const rec of blockedRecs) {
      const titleEn = resolveTranslation(en, rec.titleKey).toLowerCase();
      expect(titleEn).not.toContain('ev');
    }
  });

  it('compares tariff price and charge threshold cleanly at the exact limit (including float noise)', () => {
    const lowBatteryCalm: EnergyData = {
      pvPower: 0,
      houseLoad: 600,
      heatPumpPower: 0,
      evPower: 0,
      batteryPower: 0,
      gridPower: 600,
      batterySoC: 40,
      gridVoltage: 230,
      batteryVoltage: 51,
      pvYieldToday: 0,
      priceCurrent: 0.1 + 0.05, // 0.15000000000000002 in IEEE 754
    };
    const atLimit = buildOptimizerRecommendations(
      lowBatteryCalm,
      { ...baseSettings, chargeThreshold: 0.15 },
      formatEn,
    );
    expect(atLimit.some((r) => r.id === 'charge-window')).toBe(true);

    const aboveLimit = buildOptimizerRecommendations(
      { ...lowBatteryCalm, priceCurrent: 0.151 },
      { ...baseSettings, chargeThreshold: 0.15 },
      formatEn,
    );
    expect(aboveLimit.some((r) => r.id === 'charge-window')).toBe(false);
  });

  it('property: across all combinations of price, surplus, battery SoC and EV, never combines charge with export', () => {
    const energyArb = fc.record({
      pvPower: fc.integer({ min: 0, max: 15_000 }),
      houseLoad: fc.integer({ min: 0, max: 10_000 }),
      heatPumpPower: fc.integer({ min: 0, max: 6_000 }),
      evPower: fc.integer({ min: 0, max: 11_000 }),
      batteryPower: fc.integer({ min: -5_000, max: 5_000 }),
      gridPower: fc.integer({ min: -12_000, max: 18_000 }),
      batterySoC: fc.integer({ min: 0, max: 100 }),
      gridVoltage: fc.constant(230),
      batteryVoltage: fc.constant(52),
      pvYieldToday: fc.integer({ min: 0, max: 80 }),
      priceCurrent: fc.integer({ min: -100, max: 1000 }).map((n) => n / 1000),
      evSocPercent: fc.option(fc.integer({ min: 0, max: 100 }), { nil: undefined }),
      evDisabledBy14a: fc.option(fc.boolean(), { nil: undefined }),
    });
    const thresholdArb = fc.integer({ min: 0, max: 600 }).map((n) => n / 1000);
    const gridLimitArb = fc.integer({ min: 3, max: 25 });

    fc.assert(
      fc.property(
        energyArb,
        thresholdArb,
        gridLimitArb,
        (raw, chargeThreshold, maxGridImportKw) => {
          const data: EnergyData = {
            pvPower: raw.pvPower,
            houseLoad: raw.houseLoad,
            heatPumpPower: raw.heatPumpPower,
            evPower: raw.evPower,
            batteryPower: raw.batteryPower,
            gridPower: raw.gridPower,
            batterySoC: raw.batterySoC,
            gridVoltage: raw.gridVoltage,
            batteryVoltage: raw.batteryVoltage,
            pvYieldToday: raw.pvYieldToday,
            priceCurrent: raw.priceCurrent,
            ...(raw.evSocPercent !== undefined ? { evSocPercent: raw.evSocPercent } : {}),
            ...(raw.evDisabledBy14a !== undefined ? { evDisabledBy14a: raw.evDisabledBy14a } : {}),
          };
          const recs = buildOptimizerRecommendations(
            data,
            { ...baseSettings, chargeThreshold, maxGridImportKw },
            formatEn,
          );

          expect(recs.length).toBeGreaterThan(0);

          const hasCharge = recs.some(classifiesAsCharge);
          const hasExport = recs.some(classifiesAsExport);
          expect(hasCharge && hasExport).toBe(false);

          const hasGridLimit = recs.some((r) => r.id === 'grid-limit');
          expect(hasGridLimit && hasCharge).toBe(false);
          expect(hasGridLimit && hasExport).toBe(false);

          // At most one recommendation per physical device
          const deviceCounts = new Map<string, number>();
          for (const rec of recs) {
            if (rec.device && rec.device !== 'system') {
              const count = (deviceCounts.get(rec.device) ?? 0) + 1;
              deviceCounts.set(rec.device, count);
              expect(count).toBe(1);
            }
          }

          // Exact parity between main-thread rules and worker rules
          const workerRecs = workerApi.computeRecommendations(data, {
            chargeThreshold,
            maxGridImportKw,
            language: 'en',
            batteryMaxSoC: baseSettings.systemConfig.battery.maxSoCPercent,
          });
          expect(workerRecs).toEqual(recs);
        },
      ),
      { numRuns: 300 },
    );
  });

  it('compares ct/kWh and €/kWh consistently at the exact boundary', () => {
    expect(isPriceAtOrBelowThreshold(15, 0.15, 'ct', 'eur')).toBe(true);
    expect(isPriceAtOrBelowThreshold(15.01, 0.15, 'ct', 'eur')).toBe(false);
    expect(isPriceAtOrBelowThreshold(0.15, 15, 'eur', 'ct')).toBe(true);
    expect(isPriceAtOrBelowThreshold(Number.NaN, 0.15)).toBe(false);
  });

  it('reconcileRecommendations drops conflicting charge/export or duplicate device entries', () => {
    const mpcCharge = [
      {
        id: 'mpc-charge',
        device: 'battery' as const,
        intent: 'charge' as const,
        source: 'mpc' as const,
        severity: 'positive' as const,
        titleKey: 'optimizer.mpcBatteryCharge',
        descriptionKey: 'optimizer.mpcChargeDesc',
        value: '2.50 kW',
      },
    ];
    const exportRules = evaluateEnergyRecommendations(
      {
        pvPower: 6000,
        houseLoad: 500,
        heatPumpPower: 1000,
        evPower: 0,
        batteryPower: 0,
        gridPower: -4500,
        batterySoC: 96,
        priceCurrent: 0.25,
      },
      { chargeThreshold: 0.15, maxGridImportKw: 10 },
      formatEn,
    );
    expect(exportRules.some((r) => r.intent === 'export')).toBe(true);

    const merged = reconcileRecommendations(mpcCharge, exportRules);
    expect(merged.some((r) => r.intent === 'charge')).toBe(true);
    expect(merged.some((r) => r.intent === 'export')).toBe(false);
  });
});
