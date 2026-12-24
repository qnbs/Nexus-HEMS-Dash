import { AnimatePresence, motion } from 'motion/react';
import { useTranslation } from 'react-i18next';
import { useLocation } from 'react-router-dom';
import { routeLabels } from './route-labels';

/**
 * Displays the current page name in the mobile header.
 *
 * Reads the active route from React Router and maps it to an i18n label.
 */
export function MobilePageTitle() {
  const { t } = useTranslation();
  const { pathname } = useLocation();
  const labelKey = routeLabels[pathname] ?? 'nav.home';

  return (
    <AnimatePresence mode="wait">
      <motion.span
        key={pathname}
        className="min-w-0 truncate font-semibold text-(--color-text) text-sm lg:hidden"
        initial={{ opacity: 0, y: 4 }}
        animate={{ opacity: 1, y: 0 }}
        exit={{ opacity: 0, y: -4 }}
        transition={{ duration: 0.15 }}
      >
        {t(labelKey)}
      </motion.span>
    </AnimatePresence>
  );
}
