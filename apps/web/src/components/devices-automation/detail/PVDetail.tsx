import { useTranslation } from 'react-i18next';
import { useNumberFormat } from '../../../lib/use-number-format';
import type { EnergyData, StoredSettings } from '../../../types';
import { Disclosure } from '../../ui/Disclosure';
import { MetricRow } from '../shared/MetricRow';

export function PVDetail({ data, settings }: { data: EnergyData; settings: StoredSettings }) {
  const { num, power } = useNumberFormat();
  const { t } = useTranslation();
  const peakKWp = settings.systemConfig.pv.peakPowerKWp;
  const currentKW = data.pvPower / 1000;
  const utilizationPct = peakKWp > 0 ? (currentKW / peakKWp) * 100 : 0;

  return (
    <div className="space-y-4">
      <MetricRow label={t('devicesAuto.currentPower')} value={power(data.pvPower)} />
      <MetricRow label={t('devicesAuto.yieldToday')} value={`${num(data.pvYieldToday, 1)} kWh`} />
      <MetricRow label={t('devicesAuto.peakPower')} value={`${num(peakKWp, 1)} kWp`} />
      <MetricRow label={t('devicesAuto.utilization')} value={`${num(utilizationPct, 0)}%`} />
      <Disclosure variant="nested" title={t('devicesAuto.technicalDetails')} defaultOpen={false}>
        <div className="space-y-3">
          <MetricRow
            label={t('devicesAuto.orientation')}
            value={settings.systemConfig.pv.orientation}
          />
          <MetricRow
            label={t('devicesAuto.strings')}
            value={`${settings.systemConfig.pv.strings} × ${settings.systemConfig.pv.mpptCount} MPPT`}
          />
        </div>
      </Disclosure>
    </div>
  );
}
