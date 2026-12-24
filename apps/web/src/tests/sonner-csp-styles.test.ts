import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { withoutRuntimeStyles } from '../../vite.csp';
import { fetchBackendHealthStatus } from '../lib/adapter-mode';

/**
 * Regression guard for the "empty field at top / Sankey pushed down on every
 * command" bug: the app's strict CSP (AUD-02) meta tag sets
 * `style-src 'self' 'nonce-…'` with no 'unsafe-inline', which blocks sonner's
 * runtime-injected <style> tag. Without the bundled copy of sonner's CSS the
 * toaster loses `position: fixed` and renders inline at the top of the tree
 * (it's placed before <AppShell>), shifting the whole page down until the toast
 * auto-dismisses. Importing sonner/dist/styles.css serves the positioning rules
 * from 'self', which the CSP allows.
 */
describe('sonner CSP-safe styling', () => {
  it("main.tsx bundles sonner's stylesheet from 'self'", () => {
    // vitest runs with cwd = apps/web.
    const mainSrc = readFileSync(resolve(process.cwd(), 'src/main.tsx'), 'utf8');
    expect(mainSrc).toContain("import 'sonner/dist/styles.css'");
  });
});

describe('a clean console in the demo', () => {
  afterEach(() => vi.unstubAllGlobals());

  it("removes sonner's own style tag, which the CSP would block", () => {
    const source = readFileSync(
      resolve(process.cwd(), 'node_modules/sonner/dist/index.mjs'),
      'utf8',
    );
    expect(source).toMatch(/^__insertCSS\(/m);
    const result = withoutRuntimeStyles(source);
    expect(result).not.toMatch(/^__insertCSS\(/m);
    expect(result).toContain('export { Toaster, toast');
  });

  it('sets no directive in the page that browsers ignore there', () => {
    const page = readFileSync(resolve(process.cwd(), 'index.html'), 'utf8');
    expect(page).not.toContain('frame-ancestors');
    expect(readFileSync(resolve(process.cwd(), 'nginx.conf'), 'utf8')).toContain(
      "frame-ancestors 'none'",
    );
  });

  it('asks for the server only where one can exist', async () => {
    const request = vi.fn(async () => new Response('{"mode":"mock"}'));
    vi.stubGlobal('fetch', request);
    vi.stubGlobal('location', { hostname: 'qnbs.github.io' });
    await expect(fetchBackendHealthStatus()).resolves.toEqual({ mode: 'unknown', readOnly: false });
    expect(request).not.toHaveBeenCalled();

    vi.stubGlobal('location', { hostname: 'hems.local' });
    await expect(fetchBackendHealthStatus()).resolves.toMatchObject({ mode: 'mock' });
  });
});
