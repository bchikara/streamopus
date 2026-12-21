import type { ReactNode } from 'react';
import { CHIP, FOCUS } from '../ui';
import { guideById, guidePath, statusChip, type ConnectGuide } from '@/lib/help/connectGuides';

/**
 * One How to connect guide, shared by the side panel and its own page.
 * Order from Buffer's channel help and Restream's connect guides: what you
 * need first (Instagram must be a professional account, YouTube needs live
 * turned on), then numbered steps, then "If you see" headed by the exact
 * words the person is looking at. The status line says plainly when a
 * connection needs this server set up or is not available yet; a guide that
 * works today gets no chip (only its note, if it has one).
 */

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="py-4">
      <h3 className="text-[15px] font-semibold text-black">{title}</h3>
      <div className="mt-2 text-[14px] leading-snug text-[#4A4E55]">{children}</div>
    </section>
  );
}

export function StatusLine({ guide }: { guide: ConnectGuide }) {
  const chip = statusChip(guide.status);
  if (!chip && !guide.statusNote) return null;
  return (
    <div className="mt-3" data-testid="guide-status" data-status={guide.status}>
      {chip && <span className={`${CHIP} !bg-[#F6F7F8] !text-black`}>{chip}</span>}
      {guide.statusNote && <p className={`${chip ? 'mt-2 ' : ''}text-[14px] leading-snug text-[#4A4E55]`}>{guide.statusNote}</p>}
    </div>
  );
}

function Related({ ids, onOpen }: { ids: string[]; onOpen?: (id: string) => void }) {
  const items = ids.map((id) => guideById(id)).filter((g): g is ConnectGuide => Boolean(g));
  if (!items.length) return null;
  const link = `font-medium text-black underline underline-offset-2 ${FOCUS}`;
  return (
    <Section title="Related">
      <ul className="space-y-1">
        {items.map((g) => (
          <li key={g.id}>
            {onOpen
              ? <button type="button" onClick={() => onOpen(g.id)} className={link}>{g.title}</button>
              : <a href={guidePath(g.id)} className={link}>{g.title}</a>}
          </li>
        ))}
      </ul>
    </Section>
  );
}

/** The guide's sections. `onOpen` switches guides in place (the panel); without it related guides are links (the page). */
export function GuideBody({ guide, onOpen }: { guide: ConnectGuide; onOpen?: (id: string) => void }) {
  return (
    <div className="divide-y divide-[#E3E5E8]">
      <Section title="Where in Cue"><p>{guide.where}</p></Section>
      {guide.before.length > 0 && (
        <Section title="Before you start">
          <ul className="list-disc space-y-1 pl-5">{guide.before.map((b) => <li key={b}>{b}</li>)}</ul>
        </Section>
      )}
      <Section title="Steps">
        <ol className="list-decimal space-y-1.5 pl-5" data-testid="guide-steps">{guide.steps.map((s) => <li key={s}>{s}</li>)}</ol>
      </Section>
      {guide.fixes.length > 0 && (
        <Section title="If you see">
          <dl className="space-y-3">
            {guide.fixes.map((f) => (
              <div key={f.see}>
                <dt className="font-medium text-black">{f.see}</dt>
                <dd className="mt-0.5">{f.fix}</dd>
              </div>
            ))}
          </dl>
        </Section>
      )}
      {guide.related?.length ? <Related ids={guide.related} onOpen={onOpen} /> : null}
    </div>
  );
}
