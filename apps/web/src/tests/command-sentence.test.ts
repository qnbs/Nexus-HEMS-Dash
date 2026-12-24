import i18next, { type TFunction } from 'i18next';
import { beforeAll, describe, expect, it } from 'vitest';
import type { AdapterCommand } from '../core/adapters/EnergyAdapter';
import { DANGER_COMMANDS } from '../core/command-safety';
import { commandSentence } from '../core/command-sentence';
import { de } from '../locales/de';
import { en } from '../locales/en';

const i18n = i18next.createInstance();
beforeAll(async () => {
  await i18n.init({
    resources: { de: { translation: de }, en: { translation: en } },
    interpolation: { escapeValue: false },
  });
});

const say = (language: 'de' | 'en', type: string, value: AdapterCommand['value']): string =>
  commandSentence(
    { type, value } as AdapterCommand,
    i18n.getFixedT(language) as TFunction<'translation'>,
    language,
  );

describe('commandSentence', () => {
  it.each([
    ['SET_BATTERY_POWER', 3000, 'Batterie mit 3 kW laden?'],
    ['SET_BATTERY_POWER', -2500, 'Batterie mit 2,5 kW entladen?'],
    ['SET_BATTERY_POWER', -10, 'Batterie mit 0,01 kW entladen?'],
    ['SET_BATTERY_POWER', 0, 'Erzwungenes Laden oder Entladen der Batterie beenden?'],
    ['SET_BATTERY_MODE', 'force-charge', 'Batterie jetzt laden?'],
    ['SET_EV_POWER', 11000, 'Auto mit 11 kW laden?'],
    ['SET_EV_POWER', 0, 'Laden des Autos beenden?'],
    ['SET_EV_CURRENT', 16, 'Auto mit 16 A laden?'],
    ['SET_EV_PHASES', 3, 'Auto über 3 Phasen laden?'],
    ['SET_EV_PHASES', 1, 'Auto über 1 Phase laden?'],
    ['SET_EV_MODE', 'pv', 'Auto nur mit überschüssigem Solarstrom laden?'],
    ['STOP_CHARGING', true, 'Laden des Autos beenden?'],
    ['SET_V2X_DISCHARGE', 5000, 'Auto mit 5 kW ins Haus entladen?'],
    ['SET_GRID_LIMIT', 4200, 'Bezug aus dem Netz auf 4,2 kW begrenzen?'],
    ['SET_HEAT_PUMP_POWER', 2000, 'Wärmepumpe mit 2 kW betreiben?'],
  ] as const)('says %s %s in German', (type, value, sentence) => {
    expect(say('de', type, value)).toBe(sentence);
  });

  it('says the same in English', () => {
    expect(say('en', 'SET_BATTERY_POWER', 3000)).toBe('Charge the battery with 3 kW?');
    expect(say('en', 'SET_BATTERY_POWER', -2500)).toBe('Discharge the battery with 2.5 kW?');
  });

  it('names the mode of the heat pump as the mode selector does', () => {
    expect(say('de', 'SET_HEAT_PUMP_MODE', 3)).toContain(de.control.hpMode3);
  });

  it('never shows an internal command name for a command that needs confirmation', () => {
    const values: Record<string, AdapterCommand['value']> = {
      SET_BATTERY_MODE: 'auto',
      SET_EV_MODE: 'now',
      START_CHARGING: true,
      STOP_CHARGING: true,
    };
    for (const type of DANGER_COMMANDS) {
      for (const language of ['de', 'en'] as const) {
        const sentence = say(language, type, values[type] ?? 1);
        expect(sentence).not.toMatch(/[A-Z]{2,}_|safety\.|\{\{/);
      }
    }
  });
});
