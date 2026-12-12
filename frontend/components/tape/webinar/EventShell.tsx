'use client';

import type { CSSProperties, ReactNode } from 'react';
import { CalendarPlus } from 'lucide-react';
import { tapeFontVars } from '../fonts';
import { MadeWithCue } from '../growth/MadeWithCue';
import type { Badge } from '@/lib/growth/api';
import { BTN_SECONDARY } from '../ui';
import { CUE_LOOK, fontsHref, fontStack, logoFor, pageColors, type PageTheme } from '@/lib/webinar/brandTheme';
import { fontFacesCss } from '@/lib/stage/brand';
import { apiUrl, logoUrl, timeRange, type PageBrand, type PageDesign } from './api';
import { ReportLink } from '../trust/ReportLink';
import { WhiteLabelHead } from '../whiteLabel/WhiteLabelHead';
import type { WhiteLabelLook } from '@/lib/whiteLabel/look';
import type { ReportTarget } from '@/lib/trust/trustApi';

/**
 * The frame of the audience pages (registration, thank-you, watch and
 * replay), branded from the webinar's brand kit (Livestorm's event page,
 * Zoom Webinars branding, Luma's event page): a hero in the brand's colours
 * and fonts with the logo, title, time in the visitor's own zone and the
 * cover picture or video; below it the page body stays a light sheet, so
 * every form, notice and player reads the same whatever the brand. Colours
 * pass through lib/webinar/brandTheme.ts (contrast checked; unreadable
 * brand text falls back to black or white). Fonts are the kit's two Google
 * Fonts, swapped in when loaded, so text never waits for them.
 */

interface ShellProps {
  brand?: PageBrand; theme?: PageTheme; host?: string; title?: string; start?: number; end?: number;
  cover?: PageDesign['cover']; report?: ReportTarget; badge?: Badge | null; children: ReactNode;
  /** White label (adv-white-label): the tab shows the workspace's name and icon. */
  whiteLabel?: WhiteLabelLook | null;
}

/** The colours and fonts as CSS variables, for the hero and the accent-coloured main button below it. */
export function brandVars(brand: PageBrand | undefined, theme: PageTheme | undefined): CSSProperties {
  const look = brand ?? CUE_LOOK;
  const c = pageColors(look, theme ?? 'light');
  const own = (look.fontFiles ?? []).map((f) => f.family);
  return {
    '--ev-bg': c.bg, '--ev-text': c.text, '--ev-muted': c.muted, '--ev-accent': c.accent, '--ev-on-accent': c.onAccent,
    '--ev-heading': fontStack(look.fonts?.heading ?? 'Inter', own), '--ev-body': fontStack(look.fonts?.body ?? 'Inter', own),
  } as CSSProperties;
}

/** The main action in the brand's accent, black outline and hard shadow like every Cue main button. */
export const BRAND_BUTTON = 'inline-flex items-center justify-center gap-2 rounded-full border-2 border-black bg-[var(--ev-accent,#C7F000)] px-5 py-2.5 text-[15px] font-semibold text-[var(--ev-on-accent,#000)] shadow-[0_4px_0_0_#000] transition-[transform,box-shadow] active:translate-y-[2px] active:shadow-[0_2px_0_0_#000] disabled:opacity-60 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-black';

function Cover({ cover, title }: { cover: PageDesign['cover']; title?: string }) {
  if (cover.kind === 'image' && cover.url) {
    // eslint-disable-next-line @next/next/no-img-element -- the host's own upload from the API, any size
    return <img src={apiUrl(cover.url)} alt="" className="mt-6 aspect-[16/9] w-full rounded-[20px] border-2 border-black object-cover" fetchPriority="high" />;
  }
  if (cover.kind === 'video' && cover.url) {
    return (
      <div className="mt-6 aspect-video w-full overflow-hidden rounded-[20px] border-2 border-black bg-black">
        <iframe src={cover.url} title={title ? `${title} video` : 'Event video'} className="h-full w-full" loading="lazy" allow="encrypted-media; picture-in-picture; fullscreen" referrerPolicy="strict-origin-when-cross-origin" sandbox="allow-scripts allow-same-origin allow-presentation allow-popups" />
      </div>
    );
  }
  return null;
}

export function EventShell({ brand, theme, host, title, start, end, cover, report, badge, whiteLabel, children }: ShellProps) {
  const href = brand ? fontsHref(brand.fonts ?? CUE_LOOK.fonts) : null;
  const faces = brand ? fontFacesCss(brand, apiUrl) : '';
  const logo = brand ? logoFor(brand, pageColors(brand, theme ?? 'light').bg) : '';
  return (
    <div className={`${tapeFontVars} min-h-dvh bg-white font-tape text-black antialiased`} style={brandVars(brand, theme)}>
      {href && <><link rel="preconnect" href="https://fonts.gstatic.com" crossOrigin="anonymous" /><link rel="stylesheet" href={href} precedence="default" /></>}
      {faces && <style>{faces}</style>}
      <WhiteLabelHead look={whiteLabel} title={title} />
      <div className="bg-[var(--ev-bg)] text-[var(--ev-text)]" style={{ fontFamily: brand ? 'var(--ev-body)' : undefined }}>
        <div aria-hidden className="h-2 w-full bg-[var(--ev-accent)]" />
        <header className="mx-auto max-w-[680px] px-4 pb-8 pt-8 sm:px-6 sm:pt-12">
          {brand && logo
            // eslint-disable-next-line @next/next/no-img-element -- the host's own logo from the API, any size
            ? <img src={logoUrl(logo)} alt={brand.name} className="mb-5 h-10 w-auto max-w-[200px] object-contain" />
            : null}
          {host && <p className="text-[15px] text-[var(--ev-muted)]">{host} presents</p>}
          {title && <h1 className="mt-1 break-words text-[36px] font-medium leading-[1.05] sm:text-[48px]" style={{ fontFamily: brand ? 'var(--ev-heading)' : undefined }}><span className={brand ? '' : 'font-tape-display'}>{title}</span></h1>}
          {start !== undefined && end !== undefined && <p className="mt-3 text-[17px] font-medium">{timeRange(start, end)}</p>}
          {cover && <Cover cover={cover} title={title} />}
        </header>
      </div>
      <main className="mx-auto max-w-[680px] px-4 pb-[max(env(safe-area-inset-bottom),64px)] pt-8 sm:px-6">
        {children}
        {/* "Made with Cue" (gap-growth-loops): Free always, a paid host may turn it off; the report link (trust) at the end. */}
        <footer className="mt-12 flex flex-wrap items-center gap-2 text-[13px] text-[#4A4E55] empty:hidden">
          <MadeWithCue badge={badge} />
          {report && <ReportLink target={report} className="ml-auto" />}
        </footer>
      </main>
    </div>
  );
}

export function CalendarButtons({ calendar }: { calendar: { google: string; ics: string } }) {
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
