import type { ReactNode } from 'react';
import { useIsCompactViewport } from '../../lib/use-is-compact-viewport';
import { Disclosure } from './Disclosure';

/** Keeps long pages short on phones: the content is folded there and plain everywhere else. */
export function PhoneDisclosure({ title, children }: { title: string; children: ReactNode }) {
  if (!useIsCompactViewport()) return children;
  return (
    <Disclosure title={title}>
      <div className="space-y-4">{children}</div>
    </Disclosure>
  );
}
