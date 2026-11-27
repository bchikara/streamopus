import { renderEmail, type RenderedEmail } from '../layout';

/**
 * The email copy of an inbox line (services/notify.ts): an export finished,
 * someone mentioned you, an approval is waiting. Optional mail: the footer
 * says it came from the person's notification settings and links there, and
 * the headers carry a one-click unsubscribe for this one kind. The title is
 * already written as a sentence by the event ("Sam mentioned you on Intro").
 */

export interface NotificationMailInput {
  title: string;
  body?: string;
  /** Full address of the page the line opens. */
  url?: string;
  /** The words someone wrote (a comment, an approval note) are quoted, not run into the text. */
  quoted?: boolean;
  preferencesUrl: string;
}

export function notificationMail(o: NotificationMailInput): RenderedEmail {
  return renderEmail(o.title, {
    preheader: o.body,
    heading: o.title,
    ...(o.body ? (o.quoted ? { quote: o.body } : { paragraphs: [o.body] }) : {}),
    ...(o.url ? { button: { label: 'Open in Cue', href: o.url } } : {}),
    footer: {
      why: 'You got this because this kind of update is set to email you in Cue.',
      manage: { label: 'Manage email preferences', href: o.preferencesUrl },
    },
  });
}
