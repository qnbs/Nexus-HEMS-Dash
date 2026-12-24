import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { themeDefinitions } from '../design-tokens';

const css = readFileSync('src/index.css', 'utf8');

function luminance(hex: string): number {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const channel = Number.parseInt(hex.slice(i, i + 2), 16) / 255;
    return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
  }) as [number, number, number];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrast(a: string, b: string): number {
  const [light, dark] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (light + 0.05) / (dark + 0.05);
}

/** Every light text colour in use, such as `amber-400`. */
const used = [
  ...new Set(
    spawnSync('grep', ['-rhoE', 'text-[a-z]+-[34]00', 'src/components', 'src/pages'], {
      encoding: 'utf8',
    })
      .stdout.trim()
      .split('\n')
      .map((name) => name.replace('text-', '')),
  ),
];

describe.each(['solar-light', 'minimal-white'] as const)('%s', (theme) => {
  it.each(used)('shows text in %s dark enough to read (4.5:1)', (name) => {
    const blocks = [...css.matchAll(/([^{}]*)\{([^{}]*)\}/g)].filter(([, selector]) =>
      selector?.includes(`[data-theme='${theme}']`),
    );
    const value = blocks
      .map(([, , body]) => body?.match(new RegExp(`--color-${name}: (#[0-9a-f]{6});`))?.[1])
      .find(Boolean);
    expect(value, `--color-${name} is not set for ${theme}`).toBeDefined();
    expect(contrast(value!, themeDefinitions[theme].colors.background)).toBeGreaterThan(4.5);
  });
});

it('puts a solid colour behind the see-through page gradient', () => {
  const shell = readFileSync('src/components/layout/AppShell.tsx', 'utf8');
  expect(shell).toMatch(/colors\.glow\} 100%\), \$\{themeDefinition\.colors\.background\}`/);
});
