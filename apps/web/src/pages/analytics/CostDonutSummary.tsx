import type { TFunction } from 'i18next';
import { useNumberFormat } from '../../lib/use-number-format';

/** Net cost summary below the cost allocation donut chart. */
export const CostDonutSummary = ({
  t,
  netCost,
  gridCost,
  feedInRevenue,
}: {
  t: TFunction;
  netCost: number;
  gridCost: number;
  feedInRevenue: number;
}) => {
  const { money } = useNumberFormat();
  return (
    <div className="mt-3 rounded-xl bg-white/5 p-3">
      <div className="flex items-center justify-between text-xs">
        <span className="text-(--color-muted)">{t('analytics.netCostToday')}</span>
        <span className={`font-medium ${netCost <= 0 ? 'text-emerald-400' : 'text-orange-400'}`}>
          {netCost <= 0 ? '–' : ''}
          {money(Math.abs(netCost))}
        </span>
      </div>
      <div className="mt-1 flex flex-wrap items-center justify-between gap-1 text-(--color-muted) text-[10px]">
        <span className="truncate">
          {t('analytics.gridCostLabel')}: {money(gridCost)}
        </span>
        <span className="truncate">
          {t('analytics.feedInRevenue')}: {money(feedInRevenue)}
        </span>
      </div>
    </div>
  );
};
