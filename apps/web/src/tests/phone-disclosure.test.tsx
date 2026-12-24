import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, expect, it, vi } from 'vitest';
import { PhoneDisclosure } from '../components/ui/PhoneDisclosure';

afterEach(() => vi.restoreAllMocks());

it('keeps what was entered when the phone is turned', async () => {
  const user = userEvent.setup();
  let matches = true;
  const listeners = new Set<() => void>();
  vi.spyOn(window, 'matchMedia').mockImplementation(
    (media) =>
      ({
        get matches() {
          return matches;
        },
        media,
        addEventListener: (_: string, listener: () => void) => listeners.add(listener),
        removeEventListener: (_: string, listener: () => void) => listeners.delete(listener),
      }) as unknown as MediaQueryList,
  );
  render(
    <PhoneDisclosure title="Forecast">
      <input aria-label="Days" />
    </PhoneDisclosure>,
  );
  await user.click(screen.getByRole('button', { name: 'Forecast' }));
  await user.type(screen.getByLabelText('Days'), '7');

  act(() => {
    matches = false;
    for (const listener of listeners) listener();
  });

  expect(screen.getByLabelText('Days')).toHaveValue('7');
});
