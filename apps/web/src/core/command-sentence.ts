import { splitBatteryPower } from '@nexus-hems/shared-types';
import type { TFunction } from 'i18next';
import { formatNumber, formatPower } from '../lib/format';
import type { AdapterCommand } from './adapters/EnergyAdapter';

const BATTERY_MODE: Record<string, string> = {
  auto: 'safety.askBatteryAuto',
  'force-charge': 'safety.askBatteryForceCharge',
  'self-consumption': 'safety.askBatterySelfConsumption',
  'time-of-use': 'safety.askBatteryTimeOfUse',
};

const EV_MODE: Record<string, string> = {
  off: 'safety.askEvStop',
  now: 'safety.askEvNow',
  minpv: 'safety.askEvMinPv',
  pv: 'safety.askEvPv',
};

/** Asks in plain words whether the command should run, for example "Charge the battery with 3 kW?". */
export function commandSentence(
  { type, value }: AdapterCommand,
  t: TFunction<'translation'>,
  locale: string,
): string {
  const amount = Number(value);
  const power = formatPower(Math.abs(amount), locale);

  switch (type) {
    case 'SET_BATTERY_POWER':
      if (amount === 0) return t('safety.askBatteryRelease');
      return splitBatteryPower(amount).dischargeW > 0
        ? t('safety.askBatteryDischarge', { power })
        : t('safety.askBatteryCharge', { power });
    case 'SET_BATTERY_MODE':
      return t(BATTERY_MODE[String(value)] ?? 'safety.askBatteryMode', { value });
    case 'SET_EV_POWER':
      return amount === 0 ? t('safety.askEvStop') : t('safety.askEvCharge', { amount: power });
    case 'SET_EV_CURRENT':
      return amount === 0
        ? t('safety.askEvStop')
        : t('safety.askEvCharge', { amount: `${formatNumber(amount, locale)} A` });
    case 'SET_EV_MODE':
      return t(EV_MODE[String(value)] ?? 'safety.confirmGeneric', { type, value });
    case 'SET_EV_PHASES':
      return amount === 1 ? t('safety.askEvOnePhase') : t('safety.askEvPhases', { value });
    case 'START_CHARGING':
      return t('safety.askEvStart');
    case 'STOP_CHARGING':
      return t('safety.askEvStop');
    case 'SET_V2X_DISCHARGE':
      return t('safety.askV2X', { power });
    case 'SET_GRID_LIMIT':
      return t('safety.askGridLimit', { power });
    case 'SET_HEAT_PUMP_MODE':
      return t('safety.askHeatPumpMode', {
        mode: t(`control.hpMode${value}` as 'control.hpMode1'),
      });
    case 'SET_HEAT_PUMP_POWER':
      return t('safety.askHeatPumpPower', { power });
    default:
      return t('safety.confirmGeneric', { type, value });
  }
}
