/**
 * What a pricing card says, worked out only from the plan the server sends
 * (GET /api/billing/plans = backend config/plans.ts), so the pricing page can
 * never promise a number or a limit Cue does not apply. Pure; checked in
 * lib/billing/__checks__/pricing-view.check.mjs.
 *
 * There is no free plan (owner, 2026-12-19): every account starts with a
 * trial of the whole product, no card, and the paid plans are the only cards.
 */

export interface PlanFacts {
  id: string; name: string; price: number; aiHours: number; streamHours: number; storageGb: number;
  /** Per month when billed yearly. */
  yearlyMonthly?: number;
  producers?: number; members?: number; maxQuality?: string; maxFps?: number; avatarMinutes?: number; backupCopy?: boolean;
  /** ProRes and DNxHR exports (rec-pro-codecs). */ proCodecs?: boolean;
  autopilot?: boolean; webinars?: boolean; largeMeetings?: boolean; watermark?: boolean;
  /** The most people in one meeting (backend services/billing/meetingSeats.ts). */
  meetingMaxParticipants?: number;
  /** Not in plans.ts yet; listed only when the server sends it. */
  whiteLabel?: boolean;
}

export interface CardView { id: string; name: string; pitch: string; price: string; note: string; features: string[]; featured: boolean; cta: string; href: string }

export interface CardContext {
  /** Days of trial a new account gets (0: the server has none). */
  trialDays: number;
  /** Show the per-month price when billed yearly. */
  yearly: boolean;
  /** In the app (signed in): the button chooses the plan instead of starting a trial. */
  signedIn: boolean;
}

const PITCH: Record<string, string> = {
  creator: 'For a weekly show and its clips.',
  pro: 'For shows that publish everywhere, on autopilot.',
  business: 'For networks, brands and teams.',
};

/** Where a signed-in person chooses a plan: Settings > Plan, with checkout (the same as accessView's CHOOSE_PLAN_HREF; node checks load each file alone). */
const CHOOSE_PLAN_HREF = '/dashboard/settings?s=plan';

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
export const storageText = (gb: number) => (gb >= 1000 ? `${gb / 1000} TB` : `${gb} GB`);
const qualityText = (p: PlanFacts) => (p.maxQuality ? `${p.maxQuality === '4k' ? '4K' : '1080p'}${p.maxFps ? ` at ${p.maxFps} fps` : ''}` : '');

export function featuresOf(p: PlanFacts): string[] {
  const features = [
    `${plural(p.streamHours, 'live hour', 'live hours')} a month`,
    `${plural(p.aiHours, 'recording hour', 'recording hours')} a month, with transcripts, moments and clips`,
    `${storageText(p.storageGb)} storage`,
  ];
  if (p.maxQuality) features.push(`Record up to ${qualityText(p)}`);
  if (p.autopilot) features.push('Autopilot: Clipper, Publisher and Engager run on their own');
  if (p.webinars) features.push('Webinars with a registration page');
  const upTo = p.meetingMaxParticipants ? `, up to ${p.meetingMaxParticipants} people` : '';
  if (p.largeMeetings) features.push(`Large meetings${upTo}`);
  else if (upTo) features.push(`Meetings${upTo}`);
  if (p.members !== undefined && p.members > 1) features.push(`${plural(p.members, 'team seat', 'team seats')}`);
  if (p.whiteLabel) features.push('Your own branding (white label)');
  if (p.proCodecs) features.push('ProRes and DNxHR exports for editing apps');
  if (p.watermark === false) features.push('No Made with Cue mark');
  return features;
}

function priceOf(p: PlanFacts, yearly: boolean): { price: string; note: string } {
  if (yearly && p.yearlyMonthly && p.yearlyMonthly > 0) {
    return { price: `$${p.yearlyMonthly}`, note: `Per month, billed yearly ($${p.yearlyMonthly * 12} a year). $${p.price} billed monthly.` };
  }
  return { price: `$${p.price}`, note: 'Per month, billed monthly' };
}

export function cardOf(p: PlanFacts, c: CardContext): CardView {
  const cta = !c.signedIn && c.trialDays > 0 ? `Start ${c.trialDays}-day free trial` : `Choose ${p.name}`;
  return {
    id: p.id, name: p.name, pitch: PITCH[p.id] ?? '', featured: p.id === 'pro',
    ...priceOf(p, c.yearly),
    features: featuresOf(p),
    cta,
    href: c.signedIn ? CHOOSE_PLAN_HREF : `/signup?plan=${encodeURIComponent(p.id)}`,
  };
}

/** The trial in one sentence, from the trial plan the server sends: "14 days, no card: 3 live hours, ...". */
export function trialSummary(trial: PlanFacts | null, trialDays: number): string | null {
  if (!trial || trialDays <= 0) return null;
  const q = qualityText(trial);
  return `${trialDays} days of everything, no card needed: ${plural(trial.streamHours, 'live hour', 'live hours')}, ${plural(trial.aiHours, 'recording hour', 'recording hours')} and ${storageText(trial.storageGb)} of storage${q ? `, recording up to ${q}` : ''}. Trial exports carry a small Made with Cue mark.`;
}
