import { type AdapterEntry, useEnergyStoreBase } from '../../../core/useEnergyStore';
import {
  type ConnectionPresentation,
  isBackendWsEnabled,
  resolveConnectionPresentation,
} from '../../../lib/adapter-mode';
import { useAppStoreShallow } from '../../../store';

export interface ConnectionHealth {
  /** Same state as in the header and the sidebar. */
  presentation: ConnectionPresentation;
  /** Enabled adapters of this browser; empty in simulation and when only the backend delivers data. */
  adapters: { id: string; name: string; online: boolean }[];
  /** Something that should be connected is not. Never true in simulation. */
  isDegraded: boolean;
}

/** One view of the connections for the whole monitoring page. */
export function useConnectionHealth(): ConnectionHealth {
  const { connected, adapterMode } = useAppStoreShallow((s) => ({
    connected: s.connected,
    adapterMode: s.adapterMode,
  }));
  const serverWsConnected = useEnergyStoreBase((s) => s.serverWsConnected);
  const entries = useEnergyStoreBase((s) => s.adapters);

  const presentation = resolveConnectionPresentation(connected, adapterMode, serverWsConnected);
  if (presentation === 'simulation') return { presentation, adapters: [], isDegraded: false };

  const adapters = Object.entries<AdapterEntry>(entries)
    .filter(([, entry]) => entry.enabled)
    .map(([id, { adapter, status }]) => ({
      id,
      name: adapter.name,
      online: status === 'connected',
    }));
  const isDegraded =
    presentation === 'disconnected' ||
    adapters.some(({ online }) => !online) ||
    (isBackendWsEnabled() && !serverWsConnected);
  return { presentation, adapters, isDegraded };
}
