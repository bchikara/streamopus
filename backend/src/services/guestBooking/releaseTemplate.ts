/**
 * The starting text for a host's guest release. DRAFT, NOT LEGAL ADVICE:
 * owner/legal to replace before launch (docs/OWNER_ACTIONS.md 4.23). The host
 * edits it before guests see it; Cue never shows this text to a guest unless
 * the host picked it for a booking page. Placeholders {show} and {host} are
 * filled with the show's and host's names when the host starts from it.
 */

export const TEMPLATE_NAME = 'Guest appearance release';
export const TEMPLATE_DRAFT_MARK = 'DRAFT: replace with your own release before guests see it.';

export const RELEASE_TEMPLATE = `${TEMPLATE_DRAFT_MARK}

I agree to appear as a guest on {show}, hosted by {host}.

I give {host} permission to record my voice, image, name and likeness during the session, and to edit, publish, distribute and promote the recording, in whole or in part (including short clips, transcripts and quotes), in any format and on any platform, without payment, for as long as the show is available.

I confirm that what I share is my own, or that I have the right to share it, and that I will tell {host} before the session about anything I do not want published.

I understand that {host}, not Cue, decides how the recording is used, and that I can ask {host} about removing my appearance.`;

export const fillTemplate = (text: string, o: { show: string; host: string }): string =>
  text.split('{show}').join(o.show || 'the show').split('{host}').join(o.host || 'the host');
