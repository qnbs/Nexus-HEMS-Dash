import { render } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { PWAUpdateNotification } from '../components/PWAUpdateNotification';

const { useRegisterSW } = vi.hoisted(() => ({
  useRegisterSW: vi.fn(() => ({ updateServiceWorker: vi.fn() })),
}));

vi.mock('virtual:pwa-register/react', () => ({ useRegisterSW }));

describe('PWAUpdateNotification', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    useRegisterSW.mockClear();
  });

  it('registers the service worker in a browser', () => {
    render(<PWAUpdateNotification />);
    expect(useRegisterSW).toHaveBeenCalled();
  });

  it('registers none in the desktop app, whose web view does not support it', () => {
    vi.stubGlobal('__TAURI_INTERNALS__', {});
    render(<PWAUpdateNotification />);
    expect(useRegisterSW).not.toHaveBeenCalled();
  });
});
