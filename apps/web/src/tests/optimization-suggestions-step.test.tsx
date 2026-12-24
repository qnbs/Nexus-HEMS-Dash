import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { OptimizationSuggestionsStep } from '../components/optimization/sections/OptimizationSuggestionsStep';
import i18n from '../i18n';
import type { PredictiveRecommendation } from '../lib/predictive-ai';

const suggestion = (reason: PredictiveRecommendation['reason']): PredictiveRecommendation => ({
  action: 'wait',
  confidence: 0.9,
  reason,
  currentPrice: 0.15,
  optimalTimeSlot: {
    start: new Date(2026, 0, 1, 3, 0),
    end: new Date(2026, 0, 1, 4, 0),
    expectedPrice: 0.09,
  },
  estimatedSavings: 2.5,
});

describe('OptimizationSuggestionsStep', () => {
  it.each([
    ['cheap', /^Mit 15,0\sct\/kWh ist der Strom günstiger/],
    ['wait', /^Warten Sie bis .*2,50\s€\.$/],
    ['sun', /^Es gibt viel Solarstrom/],
    ['preheat', /^Die Batterie ist voll/],
    ['observe', /^Der Preis wird beobachtet/],
  ] as const)('gives the reason "%s" in German', async (reason, text) => {
    await i18n.changeLanguage('de');
    render(
      <OptimizationSuggestionsStep aiRecommendation={suggestion(reason)} recommendations={[]} />,
    );
    expect(screen.getByText(text)).toBeInTheDocument();
  });

  it('shows no suggestion before the analysis has finished', () => {
    render(<OptimizationSuggestionsStep aiRecommendation={null} recommendations={[]} />);
    expect(screen.queryByText(/%$/)).toBeNull();
  });
});
