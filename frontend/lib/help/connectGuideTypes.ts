/**
 * How to connect: the shape of a guide, the groups, the honest status words,
 * and every place in Cue that has a connect button (tracker
 * `help-how-to-connect`). The guide text itself lives in guidesStream.ts and
 * guidesAccounts.ts; connectGuides.ts joins them.
 *
 * No value imports, so lib/help/__checks__/connect-guides.check.mjs runs it in
 * Node with --experimental-strip-types.
 */

export type GuideGroup = 'stream' | 'social' | 'import' | 'podcast' | 'alerts' | 'calendar' | 'join';

/**
 * - works: the connection works in Cue today.
 * - server-setup: built, but it only works once Cue turns it on (the
 *   platform's app keys on the server, operator detail kept out of the
 *   guide); the guide says "once Cue turns it on" instead of promising it.
 * - not-yet: not available in Cue yet; the guide says what to prepare.
 */
export type GuideStatus = 'works' | 'server-setup' | 'not-yet';

/** "If you see" row: the words the person sees (from the platform or from Cue) and what to do. */
export interface GuideFix { see: string; fix: string }

export interface ConnectGuide {
  /** Lowercase words joined by dashes; the page lives at /help/connect/<id>. */
  id: string;
  group: GuideGroup;
  /** "Stream to YouTube". */
  title: string;
  /** One line under the title. */
  summary: string;
  status: GuideStatus;
  /** Required unless status is 'works': what is and is not possible today. */
  statusNote?: string;
  /** Where in Cue this connection is made, e.g. "Setups > a setup > Add destination". */
  where: string;
  /** What you need before you start (account type, access, settings). */
  before: string[];
  /** Numbered steps. */
  steps: string[];
  /** Common errors, in the words people see, and their fixes. */
  fixes: GuideFix[];
  /**
   * Platform facts written from the platform's help pages but not checked
   * against a live account. Never shown to people; listed for the owner.
   */
  ownerConfirm?: string[];
  /** Other guide ids worth reading next. */
  related?: string[];
}

export const GROUP_LABEL: Record<GuideGroup, string> = {
  stream: 'Go live',
  social: 'Publish posts',
  import: 'Bring in files',
  podcast: 'Podcast apps',
  alerts: 'Stream alerts',
  calendar: 'Calendar',
  join: 'Join from a phone',
};

export const GROUP_ORDER: GuideGroup[] = ['stream', 'social', 'import', 'podcast', 'alerts', 'calendar', 'join'];

/**
 * The status chip, shown only for the exceptions (owner, 2026-12-21). Most
 * guides work today, and a "Works today" chip on every row meant nothing and
 * hid the few that need Cue to turn them on. Same rule as Stripe's and
 * GitHub's docs, which badge only Beta or Preview and leave the normal case
 * unmarked. `works` has no chip.
 */
export const STATUS_LABEL: Record<Exclude<GuideStatus, 'works'>, string> = {
  'server-setup': 'Works once Cue turns it on',
  'not-yet': 'Not available yet',
};

/** The chip text for a guide, or null when it works today (no chip). */
export const statusChip = (status: GuideStatus): string | null => (status === 'works' ? null : STATUS_LABEL[status]);

/** Guide ids are lowercase words joined by single dashes. */
export const GUIDE_ID = /^[a-z0-9]+(-[a-z0-9]+)*$/;

/** The stream-key guide for a setup destination's platform (components/tape/setups/platforms.ts). */
export const streamGuideId = (platform: string): string => `stream-${platform}`;

/** The account guide for a publishing platform (lib/social/socialApi.ts SocialPlatform). */
export const socialGuideId = (platform: string): string => `social-${platform}`;

/** The public address of a guide, for support replies and Copy link. */
export const guidePath = (id: string): string => `/help/connect/${id}`;

/**
 * Every connect button in Cue and the guide it should open. `wired` means the
 * file shows a How to connect link today; the check then asserts `match` is in
 * that file. Unwired points are follow-ups: their button lives on another
 * branch or in a file this item must not edit.
 */
export interface ConnectPoint {
  where: string;
  file: string;
  guides: string[];
  wired: boolean;
  /** Text that must appear in `file` when wired. */
  match?: string;
  followUp?: string;
}

const STREAM_PLATFORM_GUIDES = ['youtube', 'twitch', 'facebook', 'linkedin', 'kick', 'tiktok', 'instagram', 'rumble', 'trovo', 'dlive', 'custom'].map(streamGuideId);

export const CONNECT_POINTS: ConnectPoint[] = [
  { where: 'Setups > a setup > destination (stream key)', file: 'components/tape/setups/SetupEditor.tsx', guides: STREAM_PLATFORM_GUIDES, wired: true, match: 'streamGuideId(d.platform)' },
  { where: 'Studio > Go live > add a destination by hand', file: 'components/studio/modals/AddDestination.tsx', guides: ['stream-youtube', 'stream-twitch', 'stream-facebook', 'stream-instagram', 'stream-tiktok', 'stream-custom'], wired: true, match: 'streamGuideId(' },
  { where: 'Settings > Publishing accounts (every platform card)', file: 'components/tape/publish/ConnectedAccounts.tsx', guides: ['social-youtube', 'social-tiktok', 'social-instagram', 'social-facebook', 'social-linkedin', 'social-x', 'social-twitch'], wired: true, match: 'socialGuideId(platform)' },
  { where: 'Studio > Go live > a signed-in destination that failed (e.g. YouTube live not turned on)', file: 'components/studio/modals/LiveStreamPanel.tsx', guides: ['stream-youtube', 'stream-twitch'], wired: true, match: 'guidePath(streamGuideId(' },
  { where: 'Library > Add recordings > Cloud or link', file: 'components/tape/library/LinkImportPanel.tsx', guides: ['import-google-drive', 'import-dropbox'], wired: true, match: 'guide="import-google-drive"' },
  { where: 'Library > Add recordings > From your phone', file: 'components/tape/library/PhonePanel.tsx', guides: ['import-phone'], wired: true, match: 'guide="import-phone"' },
  { where: 'Book > a session > Add to calendar', file: 'components/tape/schedule/SchedulePage.tsx', guides: ['calendar'], wired: true, match: 'guide="calendar"' },
  { where: 'Invite people (guest link)', file: 'components/tape/invite/InviteSheet.tsx', guides: ['join-phone'], wired: true, match: 'guide="join-phone"' },
  { where: 'Green room > Need help? > How to connect', file: 'components/studio/greenroom/ConnectHelp.tsx', guides: ['join-phone'], wired: true, match: "guidePath('join-phone')" },
  { where: 'Podcasts > a podcast > Copy RSS feed link', file: 'components/tape/podcasts/PodcastPage.tsx', guides: ['podcast-apple', 'podcast-spotify'], wired: false, followUp: 'Podcast distribution is being built on another branch; add <HowToConnect guide="podcast-apple"> next to Copy RSS feed link after it merges.' },
  { where: 'Setups > scene > Add source > Widgets (Alert box and other linked widgets)', file: 'components/tape/setups/scenes/sources.ts', guides: ['alerts-streamlabs', 'alerts-streamelements'], wired: false, followUp: 'Alert sources are being built on another branch; link the widget URL field to these guides after it merges.' },
  { where: 'Settings > Alert sources', file: 'components/tape/settings/AlertSourcesSection.tsx', guides: ['alerts-direct'], wired: true, match: 'guide="alerts-direct"' },
  { where: 'Setups > a setup > YouTube or Twitch destination > Sign in with ...', file: 'components/tape/setups/SignedInDestination.tsx', guides: ['stream-account-sign-in'], wired: false, followUp: 'Add <HowToConnect guide="stream-account-sign-in"> next to Sign in with ... once the signed-in destination rows rework (another branch, same file) has merged.' },
];
