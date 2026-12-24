import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { expect, it, vi } from 'vitest';
import { MobilePageTitle } from '../components/layout/MobilePageTitle';

vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));

it.each([
  ['/', 'nav.home'],
  ['/settings/hardware', 'nav.hardware'],
  ['/analytics/historical', 'nav.historicalAnalytics'],
  ['/monitoring/full', 'nav.monitoring'],
])('names the page %s in the phone header', (path, title) => {
  render(
    <MemoryRouter initialEntries={[path]}>
      <MobilePageTitle />
    </MemoryRouter>,
  );
  expect(screen.getByText(title)).toBeInTheDocument();
});
