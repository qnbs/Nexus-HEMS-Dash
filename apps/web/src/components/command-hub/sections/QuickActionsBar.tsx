import { FileBarChart, Sparkles } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router-dom';
import { useReadOnlyModeActive } from '../../../lib/use-read-only-mode';
import { EmergencyStop } from '../../EmergencyStop';
import { FloatingActionBar } from '../../ui/FloatingActionBar';

/** Persistent quick-actions bar: optimize, export report, emergency stop. */
export function QuickActionsBar() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const isReadOnly = useReadOnlyModeActive();

  return (
    <FloatingActionBar
      open
      ariaLabel={t('commandHub.quickActions')}
      primaryAction={
        <button
          type="button"
          onClick={() => navigate('/optimization-ai')}
          className="btn-primary focus-ring inline-flex items-center gap-2 px-4 py-2 text-sm"
        >
          <Sparkles size={16} aria-hidden="true" />
          {t('ai.optimizeNow')}
        </button>
      }
      secondaryAction={
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => navigate('/analytics')}
            className="focus-ring inline-flex items-center gap-2 rounded-xl border border-(--color-border) bg-(--color-surface-strong) px-3 py-2 font-medium text-(--color-text) text-sm transition-colors hover:bg-white/5"
          >
            <FileBarChart size={16} aria-hidden="true" />
            <span className="sr-only sm:not-sr-only">{t('command.exportReport')}</span>
          </button>
          <EmergencyStop disabled={isReadOnly} compact />
        </div>
      }
    />
  );
}
