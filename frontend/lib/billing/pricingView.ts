/**
 * What a pricing card says, worked out only from the plan the server sends
 * (GET /api/billing/plans = backend config/plans.ts), so the pricing page can
 * never promise a number or a limit Cue does not apply. Pure; checked in
 * lib/billing/__checks__/pricing-view.check.mjs.
 */

export interface PlanFacts {
  id: string; name: string; price: number; aiHours: number; streamHours: number; storageGb: number;
  producers?: number; members?: number; maxQuality?: string; maxFps?: number; avatarMinutes?: number; backupCopy?: boolean;
  /** ProRes and DNxHR exports (rec-pro-codecs). */ proCodecs?: boolean;
}

export interface CardView { id: string; name: string; pitch: string; price: string; note: string; features: string[]; limits: string[]; featured: boolean; paid: boolean; cta: string; href: string }

const PITCH: Record<string, string> = {
  free: 'Try the whole loop on a real episode.',
  creator: 'For a weekly show and its clips.',
  pro: 'For shows that publish everywhere.',
  business: 'For networks, brands and teams.',
};

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
export const storageText = (gb: number) => (gb >= 1000 ? `${gb / 1000} TB` : `${gb} GB`);

export function featuresOf(p: PlanFacts): { features: string[]; limits: string[] } {
  const features = [
    `${plural(p.aiHours, 'AI hour', 'AI hours')} a month for transcripts, moments and clips`,
    `${plural(p.streamHours, 'streaming hour', 'streaming hours')} a month`,
    `${storageText(p.storageGb)} storage`,
  ];
  if (p.maxQuality) features.push(`Record up to ${p.maxQuality === '4k' ? '4K' : '1080p'}${p.maxFps ? ` at ${p.maxFps} fps` : ''}`);
  if (p.producers !== undefined) features.push(`${plural(p.producers, 'producer seat', 'producer seats')} per show`);
  if (p.members !== undefined) features.push(plural(p.members, 'teammate', 'teammates'));
  if (p.avatarMinutes) features.push(`${p.avatarMinutes} minutes of AI avatar video a month`);
  if (p.backupCopy) features.push('A server backup copy of every guest');
  if (p.proCodecs) features.push('ProRes and DNxHR exports for editing apps');
  const limits = p.backupCopy === false ? ['No server backup copy of guests'] : [];
  return { features, limits };
}

export function cardOf(p: PlanFacts, trialDays: number, yearly: boolean): CardView {
  const paid = p.price > 0;
  const trial = paid && trialDays > 0;
  return {
    id: p.id, name: p.name, pitch: PITCH[p.id] ?? '', featured: p.id === 'creator', paid,
    price: `$${p.price}`,
    note: paid ? (yearly ? 'Per month, or billed yearly (price shown at checkout)' : 'Per month') : 'Free forever',
    ...featuresOf(p),
    cta: paid ? (trial ? `Start ${trialDays}-day trial` : `Choose ${p.name}`) : 'Start free',
    href: paid ? `/signup?plan=${encodeURIComponent(p.id)}` : '/signup',
  };
}
