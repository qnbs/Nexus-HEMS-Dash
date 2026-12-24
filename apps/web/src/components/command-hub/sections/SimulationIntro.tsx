import { ChevronRight, FlaskConical, X } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { resolveConnectionPresentation } from '../../../lib/adapter-mode';
import { useAppStoreShallow } from '../../../store';

const SUGGESTIONS = [
  { to: '/energy-flow', labelKey: 'commandHub.introEnergyFlow' },
  { to: '/tariffs', labelKey: 'commandHub.introTariffs' },
  { to: '/optimization-ai', labelKey: 'commandHub.introOptimization' },
] as const;

/** Tells new visitors that nothing here is real, and what to try first. */
export function SimulationIntro() {
  const { t } = useTranslation();
  const { connected, adapterMode, introDismissed, dismissIntro } = useAppStoreShallow((s) => ({
    connected: s.connected,
    adapterMode: s.adapterMode,
    introDismissed: s.introDismissed,
    dismissIntro: s.dismissIntro,
  }));

  if (introDismissed || resolveConnectionPresentation(connected, adapterMode) !== 'simulation') {
    return null;
  }

  return (
    <section
      aria-labelledby="simulation-intro-title"
      className="relative rounded-2xl border border-(--color-primary)/30 bg-(--color-primary)/10 p-4 pr-14 sm:p-5 sm:pr-14"
    >
      <h2
        id="simulation-intro-title"
        className="fluid-text-base flex items-center gap-2 font-semibold"
      >
        <FlaskConical size={18} className="shrink-0 text-(--color-primary)" aria-hidden="true" />
        {t('commandHub.introTitle')}
      </h2>
      <p className="mt-1 text-(--color-text) text-sm">{t('commandHub.introText')}</p>
      <ul className="mt-3 flex flex-col gap-2 sm:flex-row sm:flex-wrap">
        {SUGGESTIONS.map(({ to, labelKey }) => (
          <li key={to}>
            <Link
              to={to}
              className="focus-ring inline-flex min-h-11 items-center gap-1 rounded-xl border border-(--color-border) bg-(--color-surface-strong) px-3 font-medium text-sm transition-colors hover:border-(--color-primary)"
            >
              {t(labelKey)}
              <ChevronRight size={16} aria-hidden="true" />
            </Link>
          </li>
        ))}
      </ul>
      <button
        type="button"
        onClick={() => {
          dismissIntro();
          // The focused button is about to disappear.
          document.getElementById('main-content')?.focus();
        }}
        aria-label={t('commandHub.introClose')}
        className="focus-ring absolute top-2 right-2 flex h-11 w-11 items-center justify-center rounded-xl text-(--color-muted) transition-colors hover:text-(--color-text)"
      >
        <X size={18} aria-hidden="true" />
      </button>
    </section>
  );
}
