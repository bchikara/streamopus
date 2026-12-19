'use client';

import { apiUrl, type AgendaItem, type Speaker } from './api';

/**
 * Speakers and agenda on the registration page (Livestorm and Demio event
 * pages: who is speaking with a photo, title and a short bio, then the
 * running order). Plain lists in the light sheet; the brand accent marks the
 * agenda times. Nothing shows when the host added none.
 */

function Initials({ name }: { name: string }) {
  const letters = name.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]?.toUpperCase() ?? '').join('');
  return <span aria-hidden className="grid h-14 w-14 shrink-0 place-items-center rounded-full border-2 border-black bg-[var(--ev-accent,#C7F000)] text-[18px] font-semibold text-[var(--ev-on-accent,#000)]">{letters}</span>;
}

export function Speakers({ speakers }: { speakers: Speaker[] }) {
  if (!speakers.length) return null;
  return (
    <section aria-label="Speakers" className="mb-8">
      <h2 className="mb-3 text-[18px] font-semibold">{speakers.length === 1 ? 'Speaker' : 'Speakers'}</h2>
      <ul className="grid gap-4 sm:grid-cols-2">
        {speakers.map((s, i) => (
          <li key={`${s.name}-${i}`} className="flex gap-3">
            {s.photo
              // eslint-disable-next-line @next/next/no-img-element -- the host's own upload, small
              ? <img src={apiUrl(s.photo)} alt="" loading="lazy" className="h-14 w-14 shrink-0 rounded-full border-2 border-black object-cover" />
              : <Initials name={s.name} />}
            <div className="min-w-0">
              <p className="text-[16px] font-semibold">{s.name}</p>
              {s.title && <p className="text-[14px] text-[#4A4E55]">{s.title}</p>}
              {s.bio && <p className="mt-1 whitespace-pre-line text-[14px] leading-relaxed text-[#2B2E33]">{s.bio}</p>}
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}

export function Agenda({ agenda }: { agenda: AgendaItem[] }) {
  if (!agenda.length) return null;
  return (
    <section aria-label="Agenda" className="mb-8">
      <h2 className="mb-3 text-[18px] font-semibold">Agenda</h2>
      <ol className="space-y-3 border-l-4 border-[var(--ev-accent,#C7F000)] pl-4">
        {agenda.map((a, i) => (
          <li key={`${a.title}-${i}`}>
            <p className="text-[16px]">{a.at && <span className="mr-2 font-semibold tabular-nums">{a.at}</span>}{a.title}</p>
            {a.detail && <p className="text-[14px] text-[#4A4E55]">{a.detail}</p>}
          </li>
        ))}
      </ol>
    </section>
  );
}
