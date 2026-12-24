import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, params?: Record<string, unknown>) =>
      params && 'percent' in params ? `${key} ${params.percent}` : key,
    i18n: { language: 'en' },
  }),
}));

import type { PluginStatusService } from '../core/plugin-system';
import { PluginManager, pluginManager } from '../core/plugin-system';
import { installSamplePlugins, removeSamplePlugins, SAMPLE_PLUGINS } from '../core/sample-plugins';
import { de } from '../locales/de';
import { en } from '../locales/en';
import PluginsPage from '../pages/PluginsPage';
import { useAppStore } from '../store';

const energy = {
  ...useAppStore.getState().energyData,
  pvPower: 3000,
  houseLoad: 2000,
  heatPumpPower: 1000,
  evPower: 1000,
  priceCurrent: 0.1,
};

async function started(id: string) {
  const manager = new PluginManager();
  installSamplePlugins(manager);
  await manager.start(id);
  const { statusService } = SAMPLE_PLUGINS.find((p) => p.descriptor.id === id)!.descriptor;
  return manager.getService<PluginStatusService>(statusService!)!;
}

describe('sample plugins', () => {
  it('works out how much of the demand the sun covers', async () => {
    const status = await started('sample-solar-share');
    expect(status(energy)).toEqual({ key: 'plugins.solarShareStatus', params: { percent: 75 } });
    expect(status({ ...energy, pvPower: 9000 }).params).toEqual({ percent: 100 });
    expect(status({ ...energy, houseLoad: 0, heatPumpPower: 0, evPower: 0 }).params).toEqual({
      percent: 0,
    });
  });

  it('compares the price with the charging threshold of the user', async () => {
    const status = await started('sample-price-hint');
    useAppStore.getState().updateSettings({ chargeThreshold: 0.15 });
    expect(status(energy).key).toBe('plugins.priceHintCheap');
    expect(status({ ...energy, priceCurrent: 0.3 }).key).toBe('plugins.priceHintNormal');
  });

  it('has a name and a description in both languages', () => {
    for (const { descriptor } of SAMPLE_PLUGINS) {
      const key = descriptor.i18nKey!.replace('plugins.', '') as 'solarShare' | 'priceHint';
      for (const { plugins } of [en, de]) {
        expect(plugins[`${key}Name`]).toBeTruthy();
        expect(plugins[`${key}Description`]).toBeTruthy();
      }
    }
  });
});

describe('PluginsPage', () => {
  const renderPage = () =>
    render(
      <MemoryRouter>
        <PluginsPage embedded />
      </MemoryRouter>,
    );

  beforeEach(async () => {
    await removeSamplePlugins(pluginManager);
    useAppStore.setState({ connected: false, adapterMode: 'mock', energyData: energy });
  });

  it('shows both samples in the simulation, and a result once one is started', async () => {
    renderPage();
    await screen.findByRole('heading', { name: 'plugins.solarShareName' });
    expect(screen.getByRole('heading', { name: 'plugins.priceHintName' })).toBeInTheDocument();
    expect(screen.queryByText(/solarShareStatus/)).not.toBeInTheDocument();

    const buttons = screen.getAllByRole('button', { name: 'plugins.start' });
    await userEvent.setup().click(buttons[0]!);
    await waitFor(() =>
      expect(screen.getByText('plugins.solarShareStatus 75')).toBeInTheDocument(),
    );
  });

  it('takes the samples away when the server turns out to use real devices', async () => {
    useAppStore.setState({ adapterMode: 'unknown' });
    renderPage();
    await screen.findByRole('heading', { name: 'plugins.solarShareName' });

    act(() => useAppStore.setState({ adapterMode: 'live' }));
    expect(await screen.findByText('plugins.noPlugins')).toBeInTheDocument();
    expect(pluginManager.list()).toEqual([]);
  });
});
