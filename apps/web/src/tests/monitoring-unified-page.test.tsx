import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { useEnergyStoreBase } from '../core/useEnergyStore';
import MonitoringUnified from '../pages/Monitoring';

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string) => key,
  }),
}));

vi.mock('../components/layout/PageHeader', () => ({
  PageHeader: ({ title, actions }: { title: string; actions?: ReactNode }) => (
    <div>
      <h1>{title}</h1>
      {actions}
    </div>
  ),
}));

vi.mock('../components/ui/PageCrossLinks', () => ({
  PageCrossLinks: () => <div data-testid="page-cross-links" />,
}));

vi.mock('../components/ui/HelpTooltip', () => ({
  HelpTooltip: () => null,
}));

vi.mock('../components/ui/EmptyState', () => ({
  EmptyState: () => <div data-testid="empty-state" />,
}));

const panelControl = vi.hoisted(() => ({ shouldThrow: false }));

vi.mock('../pages/MonitoringPage', () => ({
  default: () => {
    if (panelControl.shouldThrow) throw new Error('boom');
    return <div data-testid="monitoring-detail-panel" />;
  },
}));

const storeState = vi.hoisted(() => ({
  connected: true,
  adapterMode: 'live',
  debugMode: false,
  updateSettings: vi.fn<(data: { debugMode?: boolean }) => void>(),
}));

vi.mock('../store', () => ({
  useAppStoreShallow: (
    selector: (state: {
      connected: boolean;
      adapterMode: string;
      settings: { debugMode: boolean };
      updateSettings: (data: { debugMode?: boolean }) => void;
    }) => unknown,
  ) =>
    selector({
      connected: storeState.connected,
      adapterMode: storeState.adapterMode,
      settings: { debugMode: storeState.debugMode },
      updateSettings: storeState.updateSettings,
    }),
}));

const defaultAdapters = useEnergyStoreBase.getState().adapters;

/** Enables only the given adapters, with the given connection state. */
function setAdapters(online: Record<string, boolean>): void {
  const adapters = { ...defaultAdapters };
  for (const [id, entry] of Object.entries(defaultAdapters)) {
    const status = online[id] ? 'connected' : 'disconnected';
    adapters[id] = { ...entry, enabled: id in online, status };
  }
  useEnergyStoreBase.setState({ adapters });
}

describe('Monitoring unified page', () => {
  beforeEach(() => {
    setAdapters({ 'victron-mqtt': true, knx: true });
    storeState.connected = true;
    storeState.adapterMode = 'live';
    storeState.debugMode = false;
    storeState.updateSettings.mockClear();
    panelControl.shouldThrow = false;
  });

  it('renders connected status and cross-links', () => {
    render(<MonitoringUnified />);

    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('monitoringUnified.title');
    expect(screen.getByText('common.connected')).toBeInTheDocument();
    expect(screen.getByText('monitoringUnified.systemHealthy')).toBeInTheDocument();
    expect(screen.getByTestId('page-cross-links')).toBeInTheDocument();
  });

  it('renders degraded status when disconnected', () => {
    storeState.connected = false;
    render(<MonitoringUnified />);

    expect(screen.getByText('common.disconnected')).toBeInTheDocument();
    expect(screen.getByText('monitoringUnified.systemDegraded')).toBeInTheDocument();
  });

  it('reports the simulation instead of a fault in demo mode', () => {
    storeState.connected = false;
    storeState.adapterMode = 'mock';
    render(<MonitoringUnified />);

    expect(screen.getByText('monitoringUnified.systemSimulation')).toBeInTheDocument();
    expect(screen.getAllByText('mode.simulationBadge').length).toBeGreaterThan(0);
    expect(screen.queryByText('monitoringUnified.systemDegraded')).not.toBeInTheDocument();
    expect(screen.queryByText('common.disconnected')).not.toBeInTheDocument();
    expect(screen.queryByText(/^\d+\/\d+$/)).not.toBeInTheDocument();
    expect(screen.queryByText('monitoringUnified.protocolKnx')).not.toBeInTheDocument();
  });

  it('reports a lost adapter although another one is connected', () => {
    setAdapters({ 'victron-mqtt': true, knx: false });
    render(<MonitoringUnified />);

    expect(screen.getByText('1/2')).toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent('header.degradedAdapters');
    expect(screen.queryByText('common.connected')).not.toBeInTheDocument();
    expect(screen.getByText('monitoringUnified.systemDegraded')).toBeInTheDocument();
    expect(screen.getByText('monitoringUnified.protocolKnx')).toBeInTheDocument();
    expect(screen.queryByText('monitoringUnified.protocolOcpp')).not.toBeInTheDocument();
  });

  it('marks the adapter card as critical when nothing is connected', () => {
    setAdapters({});
    storeState.connected = false;
    render(<MonitoringUnified />);

    const card = screen.getByText('0/0').closest('.glass-panel');
    expect(card?.querySelector('.energy-pulse')).toBeInTheDocument();
  });

  it('claims no adapters when only the backend connection is up', () => {
    setAdapters({});
    vi.stubEnv('VITE_BACKEND_WS', 'true');
    useEnergyStoreBase.setState({ serverWsConnected: true });
    storeState.connected = false;
    render(<MonitoringUnified />);

    expect(screen.getByRole('status')).toHaveTextContent('common.connected');
    expect(screen.getByText('monitoringUnified.systemHealthy')).toBeInTheDocument();
    expect(screen.getByText('0/0')).toBeInTheDocument();
    useEnergyStoreBase.setState({ serverWsConnected: false });
    vi.unstubAllEnvs();
  });

  it('shows summary cards while power user mode is off', () => {
    render(<MonitoringUnified />);

    expect(screen.getByText('monitoringUnified.adaptersOnline')).toBeInTheDocument();
    expect(screen.getByText('2/2')).toBeInTheDocument();
    expect(screen.getByRole('checkbox')).not.toBeChecked();
    expect(screen.queryByTestId('monitoring-detail-panel')).not.toBeInTheDocument();
  });

  it('persists the power-user toggle to settings.debugMode (single source of truth)', async () => {
    const user = userEvent.setup();
    render(<MonitoringUnified />);

    await user.click(screen.getByRole('checkbox'));

    // The toggle no longer holds local state — it writes through to the store so
    // it stays in sync with the Advanced settings tab and survives navigation.
    expect(storeState.updateSettings).toHaveBeenCalledWith({ debugMode: true });
  });

  it('renders the detail panel when power user mode (debugMode) is on', async () => {
    storeState.debugMode = true;
    render(<MonitoringUnified />);

    expect(screen.getByRole('checkbox')).toBeChecked();
    expect(screen.queryByText('monitoringUnified.adaptersOnline')).not.toBeInTheDocument();
    // Lazy-loaded panel resolves after a microtask.
    expect(await screen.findByTestId('monitoring-detail-panel')).toBeInTheDocument();
  });

  it('shows the panel fallback and recovers via "back to summary" when the panel throws', async () => {
    // Guards the crash-fix wiring: if the ErrorBoundary or fallback is removed,
    // a throwing panel would tear down the whole route instead of degrading.
    panelControl.shouldThrow = true;
    storeState.debugMode = true;
    const user = userEvent.setup();
    render(<MonitoringUnified />);

    // ErrorBoundary catches the throw and renders the panel-sized fallback.
    const fallback = await screen.findByRole('alert');
    expect(fallback).toBeInTheDocument();
    expect(screen.getByText('monitoringUnified.panelErrorTitle')).toBeInTheDocument();
    expect(screen.queryByTestId('monitoring-detail-panel')).not.toBeInTheDocument();

    // "Back to summary" turns power-user mode off via the store (single source of truth).
    await user.click(screen.getByText('monitoringUnified.panelErrorSummary'));
    expect(storeState.updateSettings).toHaveBeenCalledWith({ debugMode: false });
  });
});
