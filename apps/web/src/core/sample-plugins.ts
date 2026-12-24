/**
 * Two small plugins that show what the plugin system can do.
 * They only read values and never send a command.
 */
import { useAppStore } from '../store';
import type { Plugin, PluginManager, PluginStatusService } from './plugin-system';

function samplePlugin(
  id: string,
  i18nKey: string,
  category: 'analytics' | 'integration',
  status: PluginStatusService,
): Plugin {
  const statusService = `${id}.status`;
  return {
    descriptor: {
      id,
      name: id,
      i18nKey,
      version: '1.0.0',
      author: 'Nexus-HEMS',
      category,
      provides: [statusService],
      statusService,
    },
    activate: (context) => context.registerService(statusService, status),
  };
}

export const SAMPLE_PLUGINS: readonly Plugin[] = [
  samplePlugin('sample-solar-share', 'plugins.solarShare', 'analytics', (energy) => {
    const demand = energy.houseLoad + energy.heatPumpPower + energy.evPower;
    const share = demand > 0 ? Math.min(1, Math.max(0, energy.pvPower / demand)) : 0;
    return { key: 'plugins.solarShareStatus', params: { percent: Math.round(share * 100) } };
  }),
  samplePlugin('sample-price-hint', 'plugins.priceHint', 'integration', (energy) => ({
    key:
      energy.priceCurrent <= useAppStore.getState().settings.chargeThreshold
        ? 'plugins.priceHintCheap'
        : 'plugins.priceHintNormal',
  })),
];

const offered = new WeakSet<PluginManager>();

/** Takes the samples away again, for example when the server turns out to use real devices. */
export async function removeSamplePlugins(manager: PluginManager): Promise<void> {
  offered.delete(manager);
  for (const { descriptor } of SAMPLE_PLUGINS) await manager.uninstall(descriptor.id);
}

/** Adds the samples once, so that a removed sample stays away until the page is loaded again. */
export function installSamplePlugins(manager: PluginManager): void {
  if (offered.has(manager)) return;
  offered.add(manager);
  for (const plugin of SAMPLE_PLUGINS) manager.install(plugin);
}
