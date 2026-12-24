import { type ReactNode, useState } from 'react';
import { useIsCompactViewport } from '../../lib/use-is-compact-viewport';
import { Disclosure } from './Disclosure';

/** Keeps long pages short on phones: the content is folded there and plain everywhere else. */
export function PhoneDisclosure({ title, children }: { title: string; children: ReactNode }) {
  // Decided once: switching later would remount the content and lose what was selected in it.
  const [isCompact] = useState(useIsCompactViewport());
  if (!isCompact) return children;
  return (
    <Disclosure title={title}>
      <div className="space-y-4">{children}</div>
    </Disclosure>
  );
}
