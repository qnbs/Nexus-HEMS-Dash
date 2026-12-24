# E2E tests

**Playwright policy:** local `pnpm test:e2e` is intentionally Chromium-only. The primary CI job runs Chromium. For GitHub Pages route tests, always use base-relative navigation (`page.goto('./')`, `page.goto('./settings')`) — never `page.goto('/')` or `page.goto('/settings')`. The `baseURL` is `http://127.0.0.1:4173/Nexus-HEMS-Dash/`; an absolute path like `/settings` strips the base and lands on the wrong origin path.

**Writing new E2E tests:** Every `test.describe` block must call `await page.addInitScript(setupLocalStorage)` in `beforeEach` (imported from `./e2e-setup`). This seeds the persisted Zustand store with an empty state so tests start from a clean, known baseline.

**`VITE_E2E_TESTING`:** When `VITE_E2E_TESTING=true` is set at build time (both CI workflows do this), the service-worker `controllerchange` auto-reload in `main.tsx` is disabled. This prevents mid-test page reloads caused by the SW installing fresh in each browser context. Do not remove this guard.
