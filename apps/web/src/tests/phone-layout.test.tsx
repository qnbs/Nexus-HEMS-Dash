import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { QuickActionsBar } from '../components/command-hub/sections/QuickActionsBar';

describe('on a phone', () => {
  it('quick actions keep a name when only their icon is visible', () => {
    render(
      <MemoryRouter>
        <QuickActionsBar />
      </MemoryRouter>,
    );
    // `hidden` removes the text for screen readers too, jsdom does not know the CSS behind it.
    const names = screen.getAllByRole('button').map((button) => {
      const copy = button.cloneNode(true) as HTMLElement;
      for (const hidden of copy.querySelectorAll('.hidden')) hidden.remove();
      return copy.textContent;
    });
    expect(names).toHaveLength(3);
    for (const name of names) expect(name).not.toBe('');
  });

  it.each([
    'ConfirmDialog.tsx',
    'EmergencyStop.tsx',
    'command-palette/CommandPaletteDialog.tsx',
  ])('%s fits the screen', (file) => {
    const source = readFileSync(join(__dirname, '../components', file), 'utf8');
    const dialog = source.match(/className="([^"]*\bfixed\b[^"]*-translate-x-1\/2[^"]*)"/)?.[1];
    // Full width plus a margin moves a centred dialog out of the screen.
    expect(dialog?.split(' ')).toContain('w-[calc(100%-2rem)]');
    expect(dialog).not.toMatch(/\bmx-/);
  });
});
