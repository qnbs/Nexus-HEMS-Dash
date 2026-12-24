import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const { logCommandAuditMock, recordEmergencyStopMock, destroyMock, setAdapterStatusMock } =
  vi.hoisted(() => ({
    logCommandAuditMock: vi.fn().mockResolvedValue(undefined),
    recordEmergencyStopMock: vi.fn(),
    destroyMock: vi.fn(),
    setAdapterStatusMock: vi.fn(),
  }));

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string) => key,
  }),
}));

vi.mock('../core/command-safety', () => ({
  logCommandAudit: logCommandAuditMock,
}));

vi.mock('../lib/metrics', () => ({
  metricsCollector: {
    recordEmergencyStop: recordEmergencyStopMock,
  },
}));

vi.mock('../core/useEnergyStore', () => ({
  useEnergyStoreBase: {
    getState: () => ({
      adapters: {
        'victron-mqtt': {
          enabled: true,
          adapter: { destroy: destroyMock },
        },
      },
      setAdapterStatus: setAdapterStatusMock,
    }),
  },
}));

import { MemoryRouter } from 'react-router-dom';
import { QuickActionsBar } from '../components/command-hub/sections/QuickActionsBar';
import { EmergencyStop } from '../components/EmergencyStop';
import { de } from '../locales/de';
import { en } from '../locales/en';

describe('EmergencyStop', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('requires confirmation before executing the emergency stop', async () => {
    const user = userEvent.setup();
    render(<EmergencyStop />);

    await user.click(screen.getByRole('button', { name: 'safety.emergencyStop' }));
    expect(screen.getByText('safety.emergencyStopTitle')).toBeInTheDocument();
    expect(recordEmergencyStopMock).not.toHaveBeenCalled();
    expect(logCommandAuditMock).not.toHaveBeenCalled();
    expect(destroyMock).not.toHaveBeenCalled();
    expect(setAdapterStatusMock).not.toHaveBeenCalled();
  });

  it('logs via command-safety audit and tears down enabled adapters on confirm', async () => {
    const user = userEvent.setup();
    render(<EmergencyStop />);

    await user.click(screen.getByRole('button', { name: 'safety.emergencyStop' }));
    await user.click(screen.getByRole('button', { name: 'safety.confirmEmergencyStop' }));

    await waitFor(() => {
      expect(recordEmergencyStopMock).toHaveBeenCalledTimes(1);
    });
    await waitFor(() => {
      expect(logCommandAuditMock).toHaveBeenCalledWith(
        expect.objectContaining({
          commandType: 'SET_GRID_LIMIT',
          value: 'EMERGENCY_STOP',
          status: 'emergency_stop',
        }),
      );
    });
    expect(destroyMock).toHaveBeenCalledTimes(1);
    expect(setAdapterStatusMock).toHaveBeenCalledWith(
      'victron-mqtt',
      'disconnected',
      'Emergency stop activated',
    );
    expect(await screen.findByRole('alertdialog')).toHaveTextContent('safety.emergencyActive');
  });

  it('opens the dialog directly from the overview and covers the whole page when active', async () => {
    const user = userEvent.setup();
    render(
      <MemoryRouter>
        <QuickActionsBar />
      </MemoryRouter>,
    );

    await user.click(screen.getByRole('button', { name: 'safety.emergencyStop' }));
    expect(screen.getByRole('dialog')).toHaveTextContent('safety.emergencyStopTitle');
    expect(destroyMock).not.toHaveBeenCalled();

    await user.click(screen.getByRole('button', { name: 'safety.confirmEmergencyStop' }));
    // Inside the moving action bar, a fixed overlay would only cover the bar.
    const notice = await screen.findByRole('alertdialog');
    expect(notice.parentElement).toBe(document.body);
    expect(notice).toHaveAccessibleName('safety.emergencyActive');
    const reset = screen.getByRole('button', { name: 'safety.resetSystem' });
    await waitFor(() => expect(reset).toHaveFocus());

    await user.keyboard('{Escape}');
    await user.tab();
    expect(reset).toHaveFocus();
  });

  it('does not promise that devices are switched off', () => {
    for (const { safety } of [en, de]) {
      const texts = [
        safety.emergencyStop,
        safety.emergencyStopTitle,
        safety.emergencyStopDesc,
        safety.emergencyActiveDesc,
        safety.emergencyStopSettingsHint,
      ].join(' ');
      expect(texts).not.toMatch(/shut down|abschalten|abgeschaltet|safe state|sicheren Zustand/i);
      expect(safety.emergencyStopDesc).toMatch(/keep running|laufen .*weiter/);
    }
  });

  it('has a name that starts with the visible text, so voice control finds it', () => {
    for (const { safety } of [en, de]) {
      expect(safety.emergencyStop.toLowerCase()).toContain(safety.emergencyStopShort.toLowerCase());
    }
  });
});
