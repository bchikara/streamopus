import { renderEmail, type RenderedEmail } from '../layout';

/**
 * "Your content is ready to download" (Settings > Privacy & data > Download
 * all my content). Required: the person just asked for it, so it has no
 * unsubscribe (services/email/catalog.ts). The button opens Cue's Settings,
 * where they are signed in; the email carries no download link of its own,
 * so a forwarded or leaked email gives nobody the files. Pure.
 */

export interface ContentExportMailInput {
  name: string;
  covers: string;
  parts: number;
  links: number;
  size: string;
  expires: string;
  link: string;
}

export function contentExportReadyMail(o: ContentExportMailInput): RenderedEmail {
  const pieces = o.parts > 1 ? `${o.parts} zip files` : 'one zip file';
  const big = o.links > 0 ? ` and ${o.links} large file${o.links > 1 ? 's' : ''} to download on their own` : '';
  return renderEmail('Your Cue content is ready to download', {
    preheader: `${pieces}, ${o.size}. Download before ${o.expires}.`,
    heading: 'Your content is ready',
    paragraphs: [
      `Hi ${o.name}, the copy of ${o.covers} you asked for is ready: ${pieces}${big}, ${o.size} in all.`,
      `Download it from Settings in Cue before ${o.expires}. After that the files are deleted and you can ask for a new copy.`,
    ],
    button: { label: 'Download your content', href: o.link },
    footer: { why: 'You got this because you asked Cue for a copy of your content. Emails about something you asked for cannot be turned off.' },
  });
}
