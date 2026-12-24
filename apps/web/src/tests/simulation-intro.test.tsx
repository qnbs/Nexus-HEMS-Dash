import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key, i18n: { language: 'en' } }),
}));

import { SimulationIntro } from '../components/command-hub/sections/SimulationIntro';
import { useAppStore } from '../store';

const renderIntro = () =>
  render(
    <MemoryRouter>
      <main id="main-content" tabIndex={-1}>
        <SimulationIntro />
      </main>
    </MemoryRouter>,
  );

describe('SimulationIntro', () => {
  beforeEach(() => {
    useAppStore.setState({ connected: false, adapterMode: 'mock', introDismissed: false });
  });

  it('tells new visitors that this is a simulation and what to try', () => {
    renderIntro();
    expect(screen.getByRole('heading', { name: 'commandHub.introTitle' })).toBeInTheDocument();
    expect(screen.getAllByRole('link').map((link) => link.getAttribute('href'))).toEqual([
      '/energy-flow',
      '/tariffs',
      '/optimization-ai',
    ]);
  });

  it('stays closed after it was closed once', async () => {
    const { unmount } = renderIntro();
    await userEvent.setup().click(screen.getByRole('button', { name: 'commandHub.introClose' }));
    expect(screen.getByRole('main')).toHaveFocus();
    expect(screen.queryByText('commandHub.introTitle')).not.toBeInTheDocument();
    unmount();

    renderIntro();
    expect(screen.queryByText('commandHub.introTitle')).not.toBeInTheDocument();
    expect(localStorage.getItem('nexus-hems-store')).toContain('"introDismissed":true');
  });

  it.each([
    { adapterMode: 'live' as const, connected: false },
    { adapterMode: 'mock' as const, connected: true },
  ])('never calls a system with real devices a simulation: %o', (state) => {
    useAppStore.setState(state);
    renderIntro();
    expect(screen.queryByText('commandHub.introTitle')).not.toBeInTheDocument();
  });
});
