import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { render, screen, within } from '@testing-library/react';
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
    for (const [name, text] of [
      ['ai.optimizeNow', 'ai.optimizeNow'],
      ['command.exportReport', 'command.exportReport'],
      ['safety.emergencyStop', 'safety.emergencyStopShort'],
    ] as const) {
      const label = within(screen.getByRole('button', { name })).getByText(text);
      // jsdom does not load the CSS: `hidden` would remove the name in a browser.
      expect(label.classList).not.toContain('hidden');
    }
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
