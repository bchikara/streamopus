'use client';

import type { ReactNode } from 'react';
import { RotateCw } from 'lucide-react';
import type { ApiData } from '@/lib/net/useApiData';
import { FOCUS } from '../ui';
import { LoadFailed, type LoadFailedProps } from './LoadFailed';

/**
 * Picks what a data-driven area shows: the skeleton while the first load
 * runs, the failure with Try again, the empty state, or the content. When a
 * later refresh fails, the content stays and one quiet line says it may be
 * out of date (Linear keeps showing cached issues offline); when the reason
 * is that Cue can't be reached, the app-wide banner says it and this says
 * nothing.
 */

interface Props<T> {
  q: ApiData<T>;
  what: string;
  skeleton: ReactNode;
  isEmpty?: (data: T) => boolean;
  empty?: ReactNode;
  missing?: LoadFailedProps['missing'];
  compact?: boolean;
  children: (data: T) => ReactNode;
}

export function DataView<T>({ q, what, skeleton, isEmpty, empty, missing, compact, children }: Props<T>) {
  if (q.data === undefined) {
    if (q.error) return <LoadFailed error={q.error} what={what} onRetry={q.retry} missing={missing} compact={compact} />;
    return <>{skeleton}</>;
  }
  const stale = q.error && q.error.kind !== 'offline' && q.error.kind !== 'signed-out';
  return (
    <>
      {stale && <StaleNote what={what} onRetry={q.retry} busy={q.busy} />}
      {isEmpty?.(q.data) && empty !== undefined ? empty : children(q.data)}
    </>
  );
}

/** One line over content that could not be refreshed. */
export function StaleNote({ what, onRetry, busy }: { what: string; onRetry: () => void; busy?: boolean }) {
  return (
    <p role="status" className="mb-3 flex flex-wrap items-center gap-x-2 text-[14px] text-[#6B6F76]">
      Couldn’t refresh {what}. This may be out of date.
      <button type="button" onClick={onRetry} disabled={busy} className={`inline-flex items-center gap-1 rounded-full font-medium text-black underline underline-offset-2 disabled:opacity-50 ${FOCUS}`}><RotateCw size={13} aria-hidden /> Try again</button>
    </p>
  );
}
