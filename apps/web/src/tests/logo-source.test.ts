import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const read = (path: string) => readFileSync(join(__dirname, '../..', path), 'utf8');

/** The loading screen cannot load a file, so it carries its own copy of the logo. */
describe('logo', () => {
  const mark = read('public/icon.svg').match(/id="mark"[^>]*? d="([^"]+)"/)?.[1];

  it('is the same in the loading and recovery screens as in icon.svg', () => {
    expect(mark).toBeTruthy();
    expect(read('index.html').split(`d="${mark}"`)).toHaveLength(3);
  });

  it('is the same in the maskable icon', () => {
    expect(read('public/icon-maskable.svg')).toContain(`d="${mark}"`);
  });

  it('is valid XML, because browsers show a broken image otherwise', () => {
    for (const file of ['public/icon.svg', 'public/icon-maskable.svg']) {
      const parsed = new DOMParser().parseFromString(read(file), 'image/svg+xml');
      expect(parsed.querySelector('parsererror')?.textContent, file).toBeUndefined();
      expect(parsed.documentElement.localName).toBe('svg');
    }
  });
});
