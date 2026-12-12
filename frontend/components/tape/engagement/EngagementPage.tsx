'use client';

import Link from 'next/link';
import { ArrowLeft } from 'lucide-react';
import { tapeFontVars } from '../fonts';
import { AppBar } from '../app/AppBar';
import { FOCUS } from '../ui';
import { LoadFailed } from '../states/LoadFailed';
import { RowsSkeleton } from '../states/Skeleton';
import { useApiData } from '@/lib/net/useApiData';
import { getData } from '@/lib/net/loadError';
import { parseReport, type EngagementReport as Report } from '@/lib/engagement/report';
import { EngagementReport } from './EngagementReport';

/**
 * /dashboard/engagement/<sessionId>: one session's engagement report. Opened
 * from the session page in the Library, the recap after a show, and
 * Publish > Live shows (the old Grow). Refreshes every minute while the
 * session is live.
 */
export function EngagementPage({ sessionId }: { sessionId: string }) {
  const q = useApiData<Report | null>(`engagement:${sessionId}`, () => getData(`/api/engagement/sessions/${encodeURIComponent(sessionId)}`, (b) => parseReport(b.report)), { pollMs: 60_000 });
  const r = q.data ?? null;
  return (
    <div className={`${tapeFontVars} min-h-screen bg-white font-tape text-black antialiased`}>
      <AppBar current="publish" />
      <main className="mx-auto max-w-[880px] px-4 pb-20 pt-8 sm:px-8 sm:pt-12">
        <Link href="/dashboard/publish?tab=live" className={`inline-flex items-center gap-1.5 rounded text-[14px] text-[#4A4E55] hover:text-black ${FOCUS}`}><ArrowLeft size={14} aria-hidden /> Live shows</Link>
        {q.loading && !r && <RowsSkeleton label="Loading the engagement report" rows={4} frame={false} />}
        {q.error && !r && <LoadFailed error={q.error} what="the engagement report" onRetry={q.retry} />}
        {r && (
          <div className="mt-3 space-y-8">
            <header>
              <p className="text-[14px] font-medium text-[#4A4E55]">Engagement{r.session.live ? ' · live now' : ''}</p>
              <h1 data-testid="engagement-title" className="mt-1 font-tape-display text-[40px] font-medium leading-none sm:text-[52px]">{r.session.name}</h1>
              <p className="mt-2 text-[15px] text-[#4A4E55]"><Link href={`/dashboard/library/${encodeURIComponent(sessionId)}`} className={`underline underline-offset-2 hover:text-black ${FOCUS}`}>Open the session</Link></p>
            </header>
            <EngagementReport report={r} />
          </div>
        )}
      </main>
    </div>
  );
}
