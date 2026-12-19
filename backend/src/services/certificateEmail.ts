import { fillColour, renderEmail, type RenderedEmail } from './email/layout';
import { registrantFooter } from './webinarEmails';

/**
 * The email that carries an attendance certificate (PDF attached), in the
 * same light tape look as the other registrant emails, with the verification
 * address under the button. Pure: text and links in.
 */

export interface CertificateMailInput {
  host: string;
  title: string;
  name: string;
  code: string;
  verifyLink: string;
  unsubscribeLink: string;
  /** White label: the workspace's name in place of Cue. */
  brandName?: string;
  accent?: string;
}

export function certificateMail(o: CertificateMailInput): RenderedEmail {
  return renderEmail(`Your certificate: ${o.title}`, {
    preheader: `Your certificate of attendance for ${o.title} is attached.`,
    eyebrow: o.host,
    heading: `Thanks for attending, ${o.name}`,
    paragraphs: [`Your certificate of attendance for ${o.title} is attached as a PDF. Anyone can check it is genuine with the code ${o.code}.`],
    button: { label: 'View your certificate', href: o.verifyLink, fill: fillColour(o.accent) },
    linkNote: 'Verification page.',
    footer: registrantFooter(o.host, o.unsubscribeLink, o.brandName),
    ...(o.brandName ? { brand: o.brandName } : {}),
  });
}
