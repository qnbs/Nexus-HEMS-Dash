import { render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ForecastTable } from '../components/historical-analytics/sections/ForecastTable';
import { HEATMAP_DATA } from '../components/tariffs/data/heatmap';
import { PriceHeatmapSection } from '../components/tariffs/sections/PriceHeatmapSection';
import type { AIForecastRecord } from '../lib/db';

const i18n = vi.hoisted(() => ({ language: 'en' }));
vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key, i18n }),
}));

const forecast = {
  metric: 'pv',
  model: 'm',
  createdAt: new Date(2024, 2, 15, 14, 30).getTime(),
  accuracy: { r2: 0.9, mape: 3 },
  persistedToInflux: true,
} as AIForecastRecord;

describe('dates in the language of the app', () => {
  afterEach(() => {
    i18n.language = 'en';
  });

  it.each([
    ['en', '3/15/2024'],
    ['de', '15.3.2024'],
  ])('shows the forecast time in %s', (language, expected) => {
    i18n.language = language;
    render(<ForecastTable forecasts={[forecast]} />);
    expect(screen.getByText(new RegExp(expected))).toBeInTheDocument();
  });

  it.each([
    ['en', 'en-US'],
    ['de', 'de-DE'],
  ])('labels the price heatmap days in %s', (language, locale) => {
    i18n.language = language;
    render(<PriceHeatmapSection />);
    const days = screen.getAllByRole('rowheader').map((cell) => cell.textContent?.split(' ')[0]);
    expect(days).toEqual(
      HEATMAP_DATA.map((row) =>
        new Date(row.date).toLocaleDateString(locale, { weekday: 'short' }),
      ),
    );
  });
});
