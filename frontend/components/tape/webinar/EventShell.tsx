'use client';

import type { ReactNode } from 'react';
import { CalendarPlus } from 'lucide-react';
import { tapeFontVars } from '../fonts';
import { Wordmark } from '../SiteChrome';
import { BTN_SECONDARY } from '../ui';
import { apiUrl, logoUrl, timeRange, type CalendarLinks, type PageBrand } from './api';
import { ReportLink } from '../trust/ReportLink';
import type { ReportTarget } from '@/lib/trust/trustApi';

/**
 * The frame of the audience pages (registration and watch): the host's logo
 * and brand accent as a band on the light tape page, the event's title and
 * time in the visitor's own zone (Luma's event page), the main card below.
 * The brand colour marks the page; buttons and outlines stay black like the
 * rest of Cue so the page reads as one product.
 */

export function EventShell({ brand, host, title, start, end, report, children }: { brand?: PageBrand; host?: string; title?: string; start?: number; end?: number; report?: ReportTarget; children: ReactNode }) {
  const accent = brand?.accent ?? '#C7F000';
  return (
    <div className={`${tapeFontVars} min-h-dvh bg-white font-tape text-black antialiased`}>
      <div aria-hidden className="h-2 w-full" style={{ background: accent }} />
      <main className="mx-auto max-w-[680px] px-4 pb-[max(env(safe-area-inset-bottom),64px)] pt-8 sm:px-6 sm:pt-12">
        <header className="mb-6">
          {brand?.logo
            // eslint-disable-next-line @next/next/no-img-element -- the host's own logo from the API, any size
            ? <img src={logoUrl(brand.logo)} alt={brand.name} className="mb-5 h-10 w-auto max-w-[200px] object-contain" />
            : null}
          {host && <p className="text-[15px] text-[#4A4E55]">{host} presents</p>}
          {title && <h1 className="mt-1 break-words font-tape-display text-[36px] font-medium leading-[1.05] sm:text-[48px]">{title}</h1>}
          {start !== undefined && end !== undefined && <p className="mt-3 text-[17px] font-medium">{timeRange(start, end)}</p>}
        </header>
        {children}
        <footer className="mt-12 flex flex-wrap items-center gap-2 text-[13px] text-[#6B6F76]">
          Hosted with <Wordmark className="!text-[15px]" />
          {report && <ReportLink target={report} className="ml-auto" />}
        </footer>
      </main>
    </div>
  );
}

export function CalendarButtons({ calendar }: { calendar: CalendarLinks }) {
  return (
    <div className="flex flex-wrap gap-2">
      <a href={calendar.google} target="_blank" rel="noreferrer" className={BTN_SECONDARY}><CalendarPlus size={15} /> Google Calendar</a>
      <a href={apiUrl(calendar.ics)} className={BTN_SECONDARY}><CalendarPlus size={15} /> Apple or Outlook (.ics)</a>
    </div>
  );
}

export function Notice({ title, body }: { title: string; body?: string }) {
  return (
    <section className="rounded-[20px] bg-[#F6F7F8] p-6">
      <p className="font-tape-display text-[22px] font-medium">{title}</p>
      {body && <p className="mt-1 text-[16px] text-[#4A4E55]">{body}</p>}
    </section>
  );
}
