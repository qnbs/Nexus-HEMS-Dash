import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { render, screen } from '@testing-library/react';
import type { TFunction } from 'i18next';
import { describe, expect, it, vi } from 'vitest';
import { getDeviceStatus } from '../components/devices-automation/utils';
import { SettingsPageHeader } from '../components/settings/SettingsPageHeader';
import { getForecastableMetrics } from '../lib/ml-forecast';
import { de } from '../locales/de';
import { en } from '../locales/en';
import { useAppStore } from '../store';

const t = ((key: string) => key) as unknown as TFunction;

describe('what a visitor of the demo reads', () => {
  it('calls the battery charging when the energy flow does', () => {
    // ENERGY_SIGN_CONVENTIONS.batteryPowerW: positive is discharging, negative is charging.
    const { energyData } = useAppStore.getState();
    const label = (batteryPower: number) =>
      getDeviceStatus('storage', { ...energyData, batteryPower }, {} as never).label;
    expect(label(-1600)).toBe('devicesAuto.statusCharging');
    expect(label(1600)).toBe('devicesAuto.statusDischarging');
    expect(label(0)).toBe('devicesAuto.statusStandby');
  });

  it('does not call a price high only because it is above the own threshold', () => {
    expect(en.tariffs.priceHigh).toMatch(/threshold/);
    expect(de.tariffs.priceHigh).toMatch(/Ladeschwelle/);
  });

  it('has a translated name for every forecast metric', () => {
    for (const { labelKey } of getForecastableMetrics()) {
      const [section, key] = labelKey.split('.') as ['historicalAnalytics', string];
      for (const locale of [en, de]) {
        expect((locale[section] as Record<string, unknown>)[key], labelKey).toBeTypeOf('string');
      }
    }
  });

  it('leaves the main heading of the settings to the page header', () => {
    render(<SettingsPageHeader t={t} onExport={vi.fn()} onImport={vi.fn()} />);
    expect(screen.queryByRole('heading', { level: 1 })).toBeNull();
    expect(screen.getByRole('heading', { level: 2 })).toHaveTextContent('settings.title');
  });

  it('leaves the position of energy cards to the entry animation', () => {
    const css = readFileSync(resolve(__dirname, '../index.css'), 'utf8');
    const card = css.match(/\n\.energy-card \{([^}]*)\}/)?.[1] ?? '';
    expect(card).toMatch(/transition:/);
    expect(card).not.toMatch(/transition:[^;]*\b(all|transform)\b/);
  });
});
