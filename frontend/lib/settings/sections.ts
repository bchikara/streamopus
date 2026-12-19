/**
 * Settings' sections, their groups, the old section names that still work,
 * and the search over them (components/tape/settings/SettingsPage.tsx).
 * Pure: lib/settings/__checks__/sections.check.mjs pins it.
 *
 * Groups (owner, 2026-12-01), after Linear's grouped settings (Account /
 * Workspace / Integrations headings over one left list) and Slack's admin
 * (who you are, the workspace, connected apps, this device): a creator finds
 * a setting by what it is about, not by scanning a flat list of names. Get
 * paid (selling tickets on the creator's own Stripe) sits in Workspace next to
 * Plan & billing: one is money out, the other money in. Developer (API keys
 * and webhooks for the public API) is its own group, last, as in Linear and
 * Stripe, where builder settings sit apart from everyday ones.
 *
 * Section ids are in links (?s=...) from emails, help guides and OAuth
 * returns; renamed ids keep working through ALIASES.
 */

export type SectionId =
  | 'account' | 'security' | 'making' | 'notifications' | 'team' | 'activity' | 'audit' | 'sso' | 'white-label' | 'plan' | 'payouts' | 'money' | 'products' | 'revenue' | 'sponsors' | 'guests' | 'referrals'
  | 'publishing' | 'live' | 'alerts' | 'meeting-tools'
  | 'meeting-rules'
  | 'audio' | 'video' | 'shortcuts' | 'accessibility'
  | 'privacy' | 'ai' | 'ai-activity' | 'voices'
  | 'developer';

export interface SectionDef {
  id: SectionId;
  label: string;
  intro: string;
  /** Names of the rows inside, for the search box (what a person would type). */
  rows: readonly string[];
}

export interface GroupDef { id: string; label: string; sections: readonly SectionDef[] }

export const GROUPS: readonly GroupDef[] = [
  { id: 'workspace', label: 'Workspace', sections: [
    { id: 'account', label: 'Account', intro: 'Who you are in Cue.', rows: ['Name', 'Photo', 'Email and password', 'Sign-in methods'] },
    { id: 'security', label: 'Sign-in & security', intro: 'How you sign in, two-step sign-in, and where you are signed in.', rows: ['Password', 'Sign out', 'Two-step sign-in', 'Authenticator app', 'Recovery codes', 'Remembered devices', 'Recent sign-ins', 'Sign out everywhere'] },
    { id: 'making', label: 'What you make', intro: 'Your answers to the start questions. They set what home leads with and your recording defaults.', rows: ['What are you making?', 'Solo or with guests?'] },
    { id: 'notifications', label: 'Notifications', intro: 'What Cue tells you when work finishes, and what comes by email.', rows: ['Also email me when', 'Email'] },
    { id: 'team', label: 'Team', intro: 'Who is in this workspace and what they can do.', rows: ['Invite people', 'Team rules', 'People outside this workspace'] },
    { id: 'activity', label: 'Activity', intro: 'Who did what in this workspace, and when.', rows: ['Recent activity'] },
    { id: 'audit', label: 'Audit log', intro: 'Every change and sign-in in this workspace, with where it came from. Owners and admins.', rows: ['Audit log', 'Export CSV', 'Sign-ins', 'Security events'] },
    { id: 'sso', label: 'Single sign-on', intro: 'Sign in through Okta, Microsoft Entra ID or Google Workspace, with your verified email domains. Owners and admins.', rows: ['SSO', 'SAML', 'OpenID Connect', 'Okta', 'Microsoft Entra ID', 'Google Workspace', 'Verify domain', 'Require SSO'] },
    { id: 'white-label', label: 'White label and domain', intro: 'Your brand instead of Cue on public pages, emails and exports, and your own domain for them. Owners and admins, Business plan.', rows: ['White label', 'Remove Cue branding', 'Tab icon', 'Favicon', 'Email sender name', 'Custom domain', 'DNS records', 'CNAME'] },
    { id: 'plan', label: 'Plan & billing', intro: 'Your plan or trial, what you have used, and how you pay.', rows: ['Plans', 'Choose a plan', 'Trial', 'Read-only', 'Billing', 'Billing period', 'Recording hours', 'Live hours', 'Storage'] },
    { id: 'payouts', label: 'Get paid', intro: 'Sell webinar tickets and replays. Money goes straight to your own Stripe account.', rows: ['Selling tickets', 'Stripe account', 'Payouts, refunds and disputes'] },
    { id: 'money', label: 'Tips and members', intro: 'Tips from viewers and monthly memberships, paid to your own Stripe account.', rows: ['Tips', 'Tip amounts', 'Tips in the studio', 'Your page', 'Tips received', 'Memberships', 'Tiers', 'Members'] },
    { id: 'products', label: 'Products', intro: 'Sell files and pay-per-view replays once, paid to your own Stripe account. Buyers get their own link by email.', rows: ['New product', 'Digital products', 'Pay-per-view', 'Downloads per buyer', 'Sales', 'Refund a sale'] },
    { id: 'revenue', label: 'Revenue', intro: 'Everything you earned in Cue: tickets, tips, memberships and products, by source and by show.', rows: ['Gross', 'Net', 'Refunds', 'Cue fee', 'By show', 'Monthly recurring revenue', 'Churn', 'Download CSV'] },
    { id: 'sponsors', label: 'Sponsors', intro: 'Your brand deals: deliverables, due dates and paid status. Posts from sponsored shows say #ad and carry the sponsor link.', rows: ['Sponsor deals', 'New deal', 'Mark paid', 'Paid partnership', 'Sponsor link', 'Due dates'] },
    { id: 'guests', label: 'Guest booking', intro: 'A booking page for each show, the release guests sign, and every guest with their release status.', rows: ['Guests', 'Booking pages', 'Availability', 'Weekly hours', 'Buffer', 'Notice', 'Questions for guests', 'Releases', 'Guest release', 'Release status'] },
    { id: 'referrals', label: 'Referrals', intro: 'Your link to share Cue, who came through it, and the Made with Cue badge on your pages and exports.', rows: ['Your referral link', 'Invited', 'Signed up', 'Started a paid plan', 'Made with Cue badge'] },
  ] },
  { id: 'connections', label: 'Connections', sections: [
    { id: 'publishing', label: 'Publishing accounts', intro: 'The platforms this workspace publishes to and answers comments from.', rows: ['YouTube', 'TikTok', 'Instagram', 'Facebook', 'LinkedIn', 'X', 'Answer comments', 'Disconnect'] },
    { id: 'live', label: 'Live sources', intro: 'Channels you go live on by signing in, without pasting a stream key. A YouTube channel here is the same one as in Publishing accounts.', rows: ['Twitch', 'YouTube live', 'Allow live streaming'] },
    { id: 'alerts', label: 'Alert sources', intro: 'Where your on-stream alerts come from: Twitch, YouTube, Streamlabs, StreamElements and Ko-fi.', rows: ['Twitch alerts', 'YouTube Super Chats', 'Streamlabs', 'StreamElements', 'Ko-fi'] },
    { id: 'meeting-tools', label: 'Meeting tools', intro: 'Where the meeting agent creates issues and posts recaps for you, after you approve.', rows: ['Linear', 'Slack', 'Where follow-up work goes'] },
  ] },
  { id: 'meetings', label: 'Meetings', sections: [
    { id: 'meeting-rules', label: 'Meeting rules', intro: 'What is transcribed, what AI may do, and how long meetings are kept in this workspace.', rows: ['Who is transcribed', 'What AI may do', 'Meeting assistant', 'Meeting memory', 'Keep meetings', 'Sharing and keeping', 'Share by link', 'Changes to these rules'] },
  ] },
  { id: 'device', label: 'This device', sections: [
    { id: 'audio', label: 'Audio', intro: 'Your microphone and speaker on this computer.', rows: ['Microphone', 'Speaker', 'Microphone level', 'Noise suppression', 'Echo cancellation', 'Automatic volume', 'Sound profile', 'Studio sound'] },
    { id: 'video', label: 'Video', intro: 'Your camera on this computer.', rows: ['Camera', 'Camera quality', 'Frame rate', 'Mirror my video', 'Background & effects'] },
    { id: 'shortcuts', label: 'Keyboard shortcuts', intro: 'Every key Cue understands. Change the editor\'s and the studio\'s keys here; they are saved to your account.', rows: ['Editor', 'Studio', 'Rebind', 'Split', 'Mute', 'Home', 'Scene editor', 'Teleprompter'] },
    { id: 'accessibility', label: 'Accessibility', intro: 'Make Cue easier to use.', rows: ['Reduce motion'] },
  ] },
  { id: 'privacy-ai', label: 'Privacy & AI', sections: [
    { id: 'privacy', label: 'Privacy & data', intro: 'Your data: what Cue measures, to take with you, or to delete. We never train AI models on your content.', rows: ['No AI training on your content', 'Share product usage', 'Download my data', 'Download all my content', 'Your terms for guests', 'Delete account'] },
    { id: 'ai', label: 'AI services', intro: 'Automatic transcripts and clips, and what writes, translates and speaks for you.', rows: ['Automatic transcript and clips', 'Transcription', 'Translation', 'AI voices', 'Audio enhance', 'AI writing'] },
    { id: 'ai-activity', label: 'AI activity', intro: 'Everything the AI workers did in this workspace: clips proposed, posts drafted, replies drafted, what was sent and who approved it.', rows: ['Undo', 'Unschedule a post', 'Delete a published post', 'Dismiss a reply', 'Autopilot'] },
    { id: 'voices', label: 'Voice clones', intro: 'AI copies of a voice, each made only with recorded consent from the person it belongs to.', rows: ['Voice consent', 'Clone my voice', 'Someone else\'s voice'] },
  ] },
  { id: 'developer', label: 'Developer', sections: [
    { id: 'developer', label: 'Developer', intro: 'API keys and webhooks, to connect this workspace to your own tools.', rows: ['API keys', 'Webhooks', 'Webhook endpoints', 'Delivery log'] },
  ] },
];

export const SECTIONS: readonly SectionDef[] = GROUPS.flatMap((g) => g.sections);

/** Old section ids (links in emails, help guides, OAuth returns) and where they are now. */
export const ALIASES: Readonly<Record<string, SectionId>> = { connected: 'publishing', tools: 'meeting-tools', meetings: 'meeting-rules' };

/** The section a ?s= value names (old or new), with the OAuth return's platform: a Twitch connect lands on Live sources. */
export function sectionOf(raw: string | null | undefined, platform?: string | null): SectionDef {
  const s = (raw ?? '').trim().toLowerCase();
  const id: string = s === 'connected' && platform === 'twitch' ? 'live' : ALIASES[s] ?? s;
  return SECTIONS.find((x) => x.id === id) ?? SECTIONS[0];
}

export const groupOf = (id: SectionId): GroupDef => GROUPS.find((g) => g.sections.some((s) => s.id === id)) ?? GROUPS[0];

export interface SearchHit { section: SectionDef; row?: string }

/** Sections whose name or intro match, then rows whose name matches (each once), for the settings search box. */
export function searchSettings(query: string): SearchHit[] {
  const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return [];
  const has = (text: string) => words.every((w) => text.toLowerCase().includes(w));
  const hits: SearchHit[] = [];
  for (const section of SECTIONS) if (has(`${section.label} ${groupOf(section.id).label}`)) hits.push({ section });
  for (const section of SECTIONS) {
    if (hits.some((h) => h.section.id === section.id)) continue;
    const row = section.rows.find((r) => has(r));
    if (row) hits.push({ section, row });
    else if (has(section.intro)) hits.push({ section });
  }
  return hits;
}

/** ⌘K entries: one per section, under "Settings". */
export const settingsCommands = (): Array<{ id: string; label: string; href: string; keywords: string }> =>
  SECTIONS.map((s) => ({ id: `settings-${s.id}`, label: `Settings: ${s.label}`, href: `/dashboard/settings?s=${s.id}`, keywords: `settings ${groupOf(s.id).label} ${s.rows.join(' ')}`.toLowerCase() }));
