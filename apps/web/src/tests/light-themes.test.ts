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

/** The colour laid over the background with the given strength, like `bg-amber-400/20`. */
function tint(hex: string, background: string, strength: number): string {
  const mix = [1, 3, 5].map((i) => {
    const [top, below] = [hex, background].map((c) => Number.parseInt(c.slice(i, i + 2), 16));
    return Math.round(top! * strength + below! * (1 - strength));
  });
  return `#${mix.map((channel) => channel.toString(16).padStart(2, '0')).join('')}`;
}

/** Every light text colour in use, such as `amber-400` or `neon-green`. */
const used = [
  ...new Set(
    spawnSync(
      'grep',
      [
        '-rhoE',
        'text-([a-z]+-[34]00|neon-green|electric-blue|power-orange)|text-\\(--color-(neon-green|electric-blue|power-orange)\\)',
        'src/components',
        'src/pages',
        'src/lib',
      ],
      { encoding: 'utf8' },
    )
      .stdout.trim()
      .split('\n')
      .map((name) => name.replace(/text-(\(--color-)?|\)/g, '')),
  ),
];

it('finds the colours in use', () => {
  expect(used).toEqual(expect.arrayContaining(['amber-400', 'neon-green', 'electric-blue']));
});

describe.each(['solar-light', 'minimal-white'] as const)('%s', (theme) => {
  it.each(used)('shows text in %s dark enough to read (4.5:1)', (name) => {
    const blocks = [...css.matchAll(/([^{}]*)\{([^{}]*)\}/g)].filter(([, selector]) =>
      selector?.includes(`[data-theme='${theme}']`),
    );
    const value = blocks
      .map(([, , body]) => body?.match(new RegExp(`--color-${name}: (#[0-9a-f]{6});`))?.[1])
      .find(Boolean);
    expect(value, `--color-${name} is not set for ${theme}`).toBeDefined();
    const { background } = themeDefinitions[theme].colors;
    expect(contrast(value!, background)).toBeGreaterThan(4.5);
    expect(contrast(value!, tint(value!, background, 0.2)), 'on its own tint').toBeGreaterThan(4.5);
  });
});

it('puts a solid colour behind the see-through page gradient', () => {
  const shell = readFileSync('src/components/layout/AppShell.tsx', 'utf8');
  expect(shell).toMatch(/colors\.glow\} 100%\), \$\{themeDefinition\.colors\.background\}`/);
});

it('does not fade coloured text, only decorative icons', () => {
  const faded = spawnSync(
    'grep',
    ['-rnE', 'text-([a-z]+-[34]00|neon-green|electric-blue)/[0-9]+', 'src/components', 'src/pages'],
    { encoding: 'utf8' },
  )
    .stdout.trim()
    .split('\n')
    .filter((line) => line && !line.includes('aria-hidden'));
  expect(faded).toEqual([]);
});
