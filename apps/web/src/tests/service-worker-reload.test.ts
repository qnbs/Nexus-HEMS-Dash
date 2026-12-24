import { describe, expect, it, vi } from 'vitest';
import { reloadOnServiceWorkerUpdate } from '../lib/service-worker-reload';

function setup(controller: object | null) {
  const container = Object.assign(new EventTarget(), { controller });
  const reload = vi.fn();
  reloadOnServiceWorkerUpdate(container as unknown as ServiceWorkerContainer, reload);
  return { reload, change: () => container.dispatchEvent(new Event('controllerchange')) };
}

describe('reloadOnServiceWorkerUpdate', () => {
  it('keeps the page when the first service worker claims it', () => {
    const { reload, change } = setup(null);
    change();
    expect(reload).not.toHaveBeenCalled();
  });

  it('reloads for an update that follows the first installation', () => {
    const { reload, change } = setup(null);
    change();
    change();
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('reloads only once when an update replaces the active service worker', () => {
    const { reload, change } = setup({});
    change();
    change();
    expect(reload).toHaveBeenCalledTimes(1);
  });
});
