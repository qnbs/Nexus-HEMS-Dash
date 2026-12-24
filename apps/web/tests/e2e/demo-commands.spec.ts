import { expect, type Page, test } from '@playwright/test';
import {
  attachPageErrorHandler,
  gotoAndWaitForHealth,
  mockBackendHealth,
  setupLocalStorage,
} from './e2e-setup';

/** The dialog cancels itself after three seconds, so confirm it right away. */
async function confirmCommand(page: Page): Promise<void> {
  await page.getByRole('button', { name: /execute command|befehl ausführen/i }).click();
  await expect(page.getByText(/command executed|befehl ausgeführt/i).first()).toBeVisible();
}

test.describe('Commands in the demo', () => {
  test.beforeEach(async ({ page }) => {
    await page.addInitScript(setupLocalStorage);
    attachPageErrorHandler(page);
    await mockBackendHealth(page);
  });

  test('stops the simulated car charging', async ({ page }) => {
    await gotoAndWaitForHealth(page, './devices');
    await page
      .getByRole('button', { name: /^(off|aus)$/i })
      .first()
      .click();
    await confirmCommand(page);
    await expect(
      page.getByRole('button', { name: /^(start charging|laden starten)$/i }).first(),
    ).toBeVisible();
  });

  test('the optimization wizard sends the suggested action', async ({ page }) => {
    await gotoAndWaitForHealth(page, './optimization-ai');
    await page.getByRole('button', { name: /^(optimize now|jetzt optimieren)$/i }).click();
    const next = page.getByRole('button', { name: /^(next|weiter)$/i });
    await next.click();
    await next.click();
    await page.getByRole('button', { name: /^(apply|anwenden)$/i }).click();
    await confirmCommand(page);
  });
});
