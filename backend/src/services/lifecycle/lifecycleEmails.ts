import { renderEmail, type EmailSpec, type RenderedEmail } from '../email/layout';
import type { DigestNumbers, LifecycleKind, LifecycleTopic, Meter } from './lifecycleRules';
import { share, TOPIC_OF } from './lifecycleRules';

/**
 * Lifecycle email copy (Notion's onboarding emails: short, one action each,
 * plain words, no countdowns or guilt). Pure: links come in, so the dev
 * preview (services/email/samples.ts) and the checks render them without the
 * environment. Every one is optional mail: the footer links to the setting
 * and the List-Unsubscribe header stops that topic in one click.
 */

export interface LifecycleLinks { app: string; prefs: string; newShow: string; library: string; plan: string; publish: string }

export function lifecycleLinksFor(appBase: string): LifecycleLinks {
  const app = appBase.replace(/\/+$/, '');
  return {
    app: `${app}/dashboard`, prefs: `${app}/dashboard/settings?s=notifications`, newShow: `${app}/dashboard`,
    library: `${app}/dashboard/library`, plan: `${app}/dashboard/settings?s=plan`, publish: `${app}/dashboard/publish`,
  };
}

export type LifecycleData =
  | { kind: 'welcome' | 'first_show' | 'first_clips' | 'invite_guest' | 'winback' }
  | { kind: 'usage_near' | 'usage_reached'; meters: Meter[]; plan: string; resets: string }
  | { kind: 'digest'; numbers: DigestNumbers; week: string };

const TOPIC_WORDS: Record<LifecycleTopic, string> = {
  tips: 'tips for getting started with Cue',
  digest: 'your weekly Cue digest',
  usage: 'plan usage alerts',
};

type Body = Pick<EmailSpec, 'paragraphs' | 'facts' | 'bullets'> & { subject: string; button: { label: string; href: string } };

const pct = (m: Meter) => `${Math.min(999, Math.round(share(m) * 100))}%`;

function activation(kind: LifecycleKind, l: LifecycleLinks): Body | null {
  switch (kind) {
    case 'welcome': return {
      subject: 'Welcome to Cue',
      paragraphs: ['Cue turns one recording into clips and posts for every platform. The fastest way to see it is to record something short, even five minutes on your own.'],
      bullets: { title: 'What happens after you record', items: ['A transcript, written for you', 'Clip ideas with the best moments', 'Posts you can schedule everywhere at once'] },
      button: { label: 'Record your first show', href: l.newShow },
    };
    case 'first_show': return {
      subject: 'Record your first show',
      paragraphs: ['You have not recorded anything yet. Open the studio, check your camera and mic, and press Record. Five minutes is enough for Cue to find clips.'],
      button: { label: 'Open the studio', href: l.newShow },
    };
    case 'first_clips': return {
      subject: 'Your first clips are ready',
      paragraphs: ['Cue found moments worth sharing in your recording. Look through them, keep the ones you like, and post them from one place.'],
      button: { label: 'See your clips', href: l.library },
    };
    case 'invite_guest': return {
      subject: 'Bring a guest on your next show',
      paragraphs: ['Guests join from one link in their browser, with nothing to install. Each person is recorded on their own track, so a bad connection never spoils the recording.'],
      button: { label: 'Invite a guest', href: l.app },
    };
    case 'winback': return {
      subject: 'Your shows are still here',
      paragraphs: ['It has been a while. Everything you recorded is where you left it. If something got in the way, reply to this email and tell us; a person reads every answer.'],
      button: { label: 'Open Cue', href: l.app },
    };
    default: return null;
  }
}

function body(d: LifecycleData, l: LifecycleLinks): Body {
  if (d.kind === 'usage_near' || d.kind === 'usage_reached') {
    const reached = d.kind === 'usage_reached';
    return {
      subject: reached ? `You have reached a limit on your ${d.plan} plan` : `You have used 80% of a limit on your ${d.plan} plan`,
      paragraphs: [
        reached ? 'New work of that kind waits until the limit resets or you move up a plan. Nothing you made is touched, and a recording in progress is never stopped.' : 'This is a heads-up, not a bill: nothing is charged for going over, and nothing stops yet.',
        `Limits reset on ${d.resets}.`,
      ],
      facts: d.meters.map((m) => [m.name, `${pct(m)} used`] as [string, string]),
      button: { label: 'See your usage', href: l.plan },
    };
  }
  if (d.kind === 'digest') {
    const n = d.numbers;
    const facts: Array<[string, string]> = [['Clips made', String(n.clips)], ['Posts published', String(n.posts)]];
    if (n.views > 0) facts.push(['Views on those posts so far', n.views.toLocaleString('en-US')]);
    return { subject: `Your week on Cue: ${n.clips} clips, ${n.posts} posts`, paragraphs: [`Here is what happened in week ${d.week}.`], facts, button: { label: 'See your results', href: l.publish } };
  }
  return activation(d.kind, l) ?? { subject: 'Cue', paragraphs: [], button: { label: 'Open Cue', href: l.app } };
}

export function lifecycleMail(d: LifecycleData, name: string | undefined, l: LifecycleLinks): RenderedEmail {
  const b = body(d, l);
  const hello = name ? `Hi ${name.split(' ')[0]},` : 'Hi,';
  return renderEmail(b.subject, {
    heading: b.subject,
    paragraphs: [hello, ...(b.paragraphs ?? [])],
    ...(b.facts ? { facts: b.facts } : {}),
    ...(b.bullets ? { bullets: b.bullets } : {}),
    button: b.button,
    footer: { why: `You got this because ${TOPIC_WORDS[TOPIC_OF[d.kind]]} are on for your account. Stop them in one click, or`, manage: { label: 'Manage email preferences', href: l.prefs } },
  });
}
