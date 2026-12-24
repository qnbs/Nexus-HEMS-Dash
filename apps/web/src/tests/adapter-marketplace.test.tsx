import { readFileSync } from 'node:fs';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key, i18n: { language: 'en' } }),
}));

// Loaded here once, so that the slow first import does not count towards a test.
import '../components/plugins/BrowseAdaptersPanel';
import type { MarketplaceEntry } from '../core/adapters/adapter-marketplace';

const catalog = JSON.parse(readFileSync('public/adapter-marketplace-catalog.json', 'utf8')) as {
  adapters: MarketplaceEntry[];
};

const published: MarketplaceEntry = {
  ...catalog.adapters[0]!,
  id: 'published',
  name: 'Published adapter',
  description: 'Short text',
  available: true,
  cdnUrl: 'https://esm.sh/published@1.0.0',
};

const fetchMock = vi.fn();
const respond = (body: unknown, ok = true) =>
  fetchMock.mockResolvedValue({
    ok,
    status: ok ? 200 : 404,
    json: async () => body,
    text: async () => String(body),
  });

/** The service keeps the catalogue, so every test needs a fresh one. */
async function load() {
  vi.resetModules();
  const { adapterMarketplace } = await import('../core/adapters/adapter-marketplace');
  const { BrowseAdaptersPanel } = await import('../components/plugins/BrowseAdaptersPanel');
  return { adapterMarketplace, BrowseAdaptersPanel };
}

const headings = () => screen.queryAllByRole('heading', { level: 3 }).map((h) => h.textContent);

beforeEach(() => {
  localStorage.clear();
  fetchMock.mockReset();
  vi.stubGlobal('fetch', fetchMock);
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe('adapter catalogue', () => {
  it('is loaded from the folder of the app, as the demo is not at the root', async () => {
    vi.stubEnv('BASE_URL', '/Nexus-HEMS-Dash/');
    respond(catalog);
    const { adapterMarketplace } = await load();
    await adapterMarketplace.fetchCatalog();
    expect(fetchMock.mock.calls[0]?.[0]).toBe('/Nexus-HEMS-Dash/adapter-marketplace-catalog.json');
  });

  it('offers no installation for ideas without a published package', async () => {
    respond(catalog);
    const { BrowseAdaptersPanel } = await load();
    render(<BrowseAdaptersPanel />);
    expect(await screen.findAllByText('marketplace.notAvailable')).toHaveLength(
      catalog.adapters.length,
    );
    expect(screen.queryByRole('button', { name: 'marketplace.install' })).not.toBeInTheDocument();
  });

  it('refuses to load such an idea, even when asked directly', async () => {
    respond(catalog);
    const { adapterMarketplace } = await load();
    const result = await adapterMarketplace.install(catalog.adapters[0]!);
    expect(result).toEqual({ success: false, error: expect.stringContaining('not available') });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('can be searched and filtered', async () => {
    respond({ ...catalog, adapters: [...catalog.adapters, published] });
    const user = userEvent.setup();
    const { BrowseAdaptersPanel } = await load();
    render(<BrowseAdaptersPanel />);
    await screen.findByRole('heading', { name: 'Published adapter' });

    const search = screen.getByRole('searchbox');
    await user.type(search, 'published');
    await waitFor(() => expect(headings()).toEqual(['Published adapter']));

    await user.clear(search);
    await user.type(search, 'no such adapter');
    expect(await screen.findByText('marketplace.noResults')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'common.reset' }));
    await user.click(screen.getByRole('tab', { name: /cat_analytics/ }));
    const analytics = catalog.adapters.filter((a) => a.category === 'analytics');
    await waitFor(() => expect(headings()).toEqual(analytics.map((a) => a.name)));
  });

  it('says when it cannot be loaded', async () => {
    respond({}, false);
    const { BrowseAdaptersPanel } = await load();
    render(<BrowseAdaptersPanel />);
    expect(await screen.findByRole('alert')).toHaveTextContent('HTTP 404');
  });
});

describe('installing a published adapter', () => {
  it.each([
    ['an address outside the list', { cdnUrl: 'https://evil.example/x.js' }, 'allowlist'],
    ['a broken version', { version: 'latest' }, 'Invalid semver'],
    ['a missing signature', { verified: true }, 'Signature verification failed'],
    ['a wrong signature', { verified: true, signature: 'AAAA' }, 'Signature verification failed'],
  ])('is refused with %s', async (_name, change, message) => {
    respond({ ...catalog, adapters: [published] });
    const { adapterMarketplace } = await load();
    const result = await adapterMarketplace.install({ ...published, ...change });
    expect(result).toEqual({ success: false, error: expect.stringContaining(message) });
    expect(adapterMarketplace.isInstalled('published')).toBe(false);
    expect(fetchMock.mock.calls.some(([url]) => String(url).startsWith('https://'))).toBe(false);
  });

  it('shows the reason when the package cannot be loaded', async () => {
    respond({ ...catalog, adapters: [published] });
    const { BrowseAdaptersPanel } = await load();
    render(<BrowseAdaptersPanel />);
    const button = await screen.findByRole('button', { name: 'marketplace.install' });
    respond('', false);
    await userEvent.setup().click(button);
    expect(await screen.findByRole('alert')).toHaveTextContent('Module fetch failed: HTTP 404');
  });
});
