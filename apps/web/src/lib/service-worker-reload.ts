/**
 * Reloads the page once when a new service worker replaces the one that served it.
 * On a first visit the page has no controller yet. The new worker then only claims the page,
 * which already runs the current version, so a reload would just throw away its state.
 */
export function reloadOnServiceWorkerUpdate(
  serviceWorker: ServiceWorkerContainer,
  reload: () => void,
): void {
  let hadController = serviceWorker.controller !== null;
  let reloading = false;
  serviceWorker.addEventListener('controllerchange', () => {
    if (!hadController) {
      hadController = true;
      return;
    }
    if (reloading) return;
    reloading = true;
    reload();
  });
}
