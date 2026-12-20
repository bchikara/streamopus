import { renderEmail, type RenderedEmail } from '../layout';

/**
 * The batched collaboration email (services/notifyDigest.ts; Figma's and
 * Linear's comment digests): one line per update the person has not read in
 * the app, each with its own link, newest last, and one button to the inbox.
 * Words people wrote are kept short (the inbox line's excerpt).
 */

export interface DigestLine { title: string; body?: string; url?: string }

export function digestMail(o: { lines: DigestLine[]; inboxUrl: string; preferencesUrl: string }): RenderedEmail {
  const n = o.lines.length;
  const subject = n === 1 ? o.lines[0].title : `${n} updates on your work in Cue`;
  return renderEmail(subject, {
    preheader: o.lines.slice(0, 2).map((l) => l.title).join(' · '),
    heading: n === 1 ? 'One update you have not seen' : `${n} updates you have not seen`,
    bullets: { title: 'Comments and approvals', items: o.lines.map((l) => `${l.title}${l.body ? `: ${l.body}` : ''}`) },
    links: o.lines.filter((l) => l.url).slice(0, 10).map((l) => ({ label: l.title.length > 80 ? `${l.title.slice(0, 77)}...` : l.title, href: l.url as string })),
    button: { label: 'Open your inbox', href: o.inboxUrl },
    footer: {
      why: 'You got this because comment and approval emails are batched for you in Cue. Mentions still arrive at once.',
      manage: { label: 'Manage email preferences', href: o.preferencesUrl },
    },
  });
}
