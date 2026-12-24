import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PWAUpdateNotification } from '../components/PWAUpdateNotification';
import i18n, { i18nReady } from '../i18n';

type Options = {
  onRegisteredSW: (url: string, registration?: Partial<ServiceWorkerRegistration>) => void;
  onRegisterError: (error: unknown) => void;
  onNeedRefresh: () => void;
  onOfflineReady: () => void;
};

const { useRegisterSW, updateServiceWorker } = vi.hoisted(() => {
  const updateServiceWorker = vi.fn(async () => {});
  return {
    updateServiceWorker,
    useRegisterSW: vi.fn((_options: unknown) => ({ updateServiceWorker })),
  };
});

vi.mock('virtual:pwa-register/react', () => ({ useRegisterSW }));

const options = () => useRegisterSW.mock.calls.at(-1)?.[0] as Options;

describe('PWAUpdateNotification', () => {
  beforeEach(async () => {
    await i18nReady;
    await i18n.changeLanguage('en');
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    useRegisterSW.mockClear();
    updateServiceWorker.mockClear();
  });

  it('registers no service worker in the desktop app, whose web view does not support it', () => {
    vi.stubGlobal('__TAURI_INTERNALS__', {});
    render(<PWAUpdateNotification />);
    expect(useRegisterSW).not.toHaveBeenCalled();
  });

  it('offers a restart when a new version is ready', () => {
    render(<PWAUpdateNotification />);
    act(() => options().onNeedRefresh());

    const restart = screen.getByRole('button', { name: 'Restart' });
    fireEvent.click(restart);

    expect(updateServiceWorker).toHaveBeenCalledWith(true);
    expect(restart).toBeDisabled();
  });

  it('can close the message about a new version', async () => {
    render(<PWAUpdateNotification />);
    act(() => options().onNeedRefresh());
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    await waitFor(() => expect(screen.queryByText('Update ready')).not.toBeInTheDocument());
  });

  it('says when the app works offline', () => {
    render(<PWAUpdateNotification />);
    act(() => options().onOfflineReady());
    expect(screen.getByRole('status')).toHaveTextContent('Offline Ready');
  });

  it('shows a failed registration until it is dismissed', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    render(<PWAUpdateNotification />);
    act(() => options().onRegisterError(new Error('no worker')));
    expect(screen.getByRole('alert')).toHaveTextContent('Service Worker registration failed');
    fireEvent.click(screen.getByRole('button', { name: 'Dismiss' }));
    await waitFor(() => expect(screen.queryByRole('alert')).not.toBeInTheDocument());
  });

  it('looks for a new version when the connection returns, but not again right away', () => {
    const update = vi.fn(async () => undefined);
    render(<PWAUpdateNotification />);
    act(() => options().onRegisteredSW('/sw.js', { update } as never));
    expect(update).toHaveBeenCalledTimes(1);

    fireEvent(window, new Event('online'));
    fireEvent(window, new Event('online'));
    expect(update).toHaveBeenCalledTimes(2);
  });
});
