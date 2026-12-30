import { render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AIOptimizerPanel } from '../components/AIOptimizerPanel';
import { DEMO_ENERGY_DATA } from '../lib/demo-data';
import { numberFormat } from '../lib/number-format';
import { evaluateEnergyRecommendations } from '../lib/recommendation-rules';
import { useAppStore } from '../store';

vi.mock('../core/useAIWorker', () => ({
  useAIWorker: () => ({
    computeRecommendations: vi.fn(async (energyData, settings) =>
      evaluateEnergyRecommendations(
        energyData,
        {
          chargeThreshold: settings.chargeThreshold,
          maxGridImportKw: settings.maxGridImportKw,
          ...(settings.batteryMaxSoC !== undefined
            ? { batteryMaxSoC: settings.batteryMaxSoC }
            : {}),
        },
        numberFormat(settings.language),
      ),
    ),
  }),
}));

describe('AIOptimizerPanel honest labels (#543)', () => {
  beforeEach(() => {
    useAppStore.setState({
      connected: false,
      adapterMode: 'mock',
      energyData: DEMO_ENERGY_DATA,
    });
  });

  it('labels deterministic rules as Rule and Simulation in demo mode (never Live)', async () => {
    render(<AIOptimizerPanel />);

    await waitFor(() => {
      expect(screen.getByText('recommendations.sourceRule')).toBeInTheDocument();
    });
    expect(screen.getByText('recommendations.dataSimulation')).toBeInTheDocument();
    expect(screen.queryByText('common.live')).not.toBeInTheDocument();
  });

  it('shows Live alongside Rule only when connected', async () => {
    useAppStore.setState({ connected: true, adapterMode: 'live' });
    render(<AIOptimizerPanel />);

    await waitFor(() => {
      expect(screen.getByText('common.live')).toBeInTheDocument();
    });
    expect(screen.getByText('recommendations.sourceRule')).toBeInTheDocument();
    expect(screen.queryByText('recommendations.dataSimulation')).not.toBeInTheDocument();
  });
});
