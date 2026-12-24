import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';

const lines = readFileSync('src/locales/de.ts', 'utf8').split('\n');
const matching = (pattern: RegExp) => lines.filter((line) => pattern.test(line));

it('always addresses the user with "Sie"', () => {
  expect(matching(/(?<!\p{L})(du|dir|dich|dein(e[mnrs]?)?)(?!\p{L})/iu)).toEqual([]);
  expect(
    matching(/(?<!\p{L})(Aktiviere|Füge|Gib|Klicke|Öffne|Tippe|Verwende|Wähle)(?!\p{L})/u),
  ).toEqual([]);
});

it('does not use technical jargon in titles and descriptions', () => {
  expect(
    matching(/Lifecycle|Round-Trip|ML-Forecast|KI-Forecast|Adapter-Health|OSGi-inspiriert/),
  ).toEqual([]);
});
