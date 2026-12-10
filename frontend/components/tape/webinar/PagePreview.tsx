'use client';

import { useState } from 'react';
import { useApiData } from '@/lib/net/useApiData';
import { RowsSkeleton } from '../states/Skeleton';
import { SEGMENT, SEGMENTED } from '../ui';
import { EventShell } from './EventShell';
import { RegisterBody, Registered } from './RegisterPage';
import { loadPublicPage, type PageBrand, type PageDesign, type PublicPage, type WebinarField } from './api';

/**
 * The live preview beside the page editor (Typeform and Livestorm: the real
 * page, redrawn on every keystroke, never a mock-up). It draws the same
 * components visitors get, from the saved page plus the unsaved draft, and
 * can switch to the thank-you. The form in it sends nothing.
 */

export interface PreviewDraft { fields: WebinarField[]; page: PageDesign; brand: PageBrand }

export function PagePreview({ publicId, draft, version }: { publicId: string; draft: PreviewDraft; version: number }) {
  const [view, setView] = useState<'form' | 'thanks'>('form');
  const { data } = useApiData<PublicPage>(`webinar-preview:${publicId}:${version}`, () => loadPublicPage(publicId));
  if (!data) return <RowsSkeleton label="Loading the preview" rows={4} frame={false} />;
  // A closed or full page still previews its form: the host is designing it.
  const page: PublicPage = { ...data, fields: draft.fields, page: draft.page, brand: draft.brand, state: 'open', ticket: data.ticket ?? null };
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-[15px] font-semibold">Preview</p>
        <div role="radiogroup" aria-label="Preview page" className={SEGMENTED}>
          <button type="button" role="radio" aria-checked={view === 'form'} onClick={() => setView('form')} className={SEGMENT}>Registration</button>
          <button type="button" role="radio" aria-checked={view === 'thanks'} onClick={() => setView('thanks')} className={SEGMENT}>Thank-you</button>
        </div>
      </div>
      <div aria-label="Page preview" className="max-h-[820px] overflow-y-auto rounded-[20px] border-[1.5px] border-black [&>div]:!min-h-0">
        <EventShell brand={page.brand} theme={page.page?.theme} host={page.host} title={page.title} start={page.start} end={page.end} cover={page.page?.cover}>
          {view === 'form'
            ? <RegisterBody key={JSON.stringify(draft.fields)} page={page} publicId={publicId} preview />
            : <Registered answer={{ ok: true, kind: 'new' }} page={page} preview />}
        </EventShell>
      </div>
    </div>
  );
}
