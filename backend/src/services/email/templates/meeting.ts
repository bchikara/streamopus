import { renderEmail, type RenderedEmail } from '../layout';

/**
 * Meeting mail (services/meetingFollowUp.ts, services/meetingReminders.ts).
 * The follow-up is the host's own words, sent only when the host presses
 * Send; the reminder goes only for items the host turned a reminder on for.
 * Both carry a stop link for that address (EmailSuppression kinds), and
 * Reply-To the host so a reply reaches a person.
 */

export interface MeetingFollowUpInput {
  host: string;
  meeting: string;
  /** "Wednesday, November 25" */
  day: string;
  subject: string;
  body: string;
  stopLink: string;
}

export function meetingFollowUpMail(o: MeetingFollowUpInput): RenderedEmail {
  return renderEmail(o.subject || `Notes from ${o.meeting}`, {
    preheader: `${o.host} sent the notes from ${o.meeting}`,
    eyebrow: `${o.host} sent notes from`,
    heading: o.meeting,
    emphasis: o.day,
    letter: o.body,
    footer: {
      why: `You got this because you were in ${o.meeting} and ${o.host} sent the notes through Cue. Replying reaches ${o.host}.`,
      manage: { label: 'Stop meeting follow-ups and reminders', href: o.stopLink },
    },
  });
}

export interface MeetingReminderInput {
  host: string;
  meeting: string;
  day: string;
  item: string;
  /** The meeting page, for owners with an account (a guest's link would not open). */
  link?: string;
  stopLink: string;
}

export function meetingReminderMail(o: MeetingReminderInput): RenderedEmail {
  return renderEmail(`Due today: ${o.item}`, {
    preheader: `An action item from ${o.meeting} is due today`,
    eyebrow: `From ${o.meeting} on ${o.day}`,
    heading: 'Due today',
    quote: o.item,
    paragraphs: [`${o.host} asked Cue to remind you the morning this is due. If it is already done, tick it on the meeting page.`],
    ...(o.link ? { button: { label: 'Open the meeting notes', href: o.link } } : {}),
    footer: {
      why: `You got this because ${o.host} set a reminder on an action item you own from ${o.meeting}.`,
      manage: { label: 'Stop meeting follow-ups and reminders', href: o.stopLink },
    },
  });
}
