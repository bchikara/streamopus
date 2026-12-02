/**
 * Which platforms the comment inbox works with, and where each one stands for
 * this workspace. Mirrors the backend Engager (services/engage/platforms.ts):
 * YouTube, Instagram and Facebook have comment adapters, and every adapter
 * both replies and hides on the platform (YouTube holds for review, Instagram
 * and Facebook hide), so neither action is YouTube-only. TikTok, LinkedIn and
 * X do not let Cue read comments; the server says why.
 *
 * No imports: runs bare under node's type stripping in its check.
 */

export type EngageState = 'ready' | 'not-set-up' | 'not-available';

/** One platform as GET /api/engage/status reports it (older servers send no `state`). */
export interface EngagePlatformIn { platform: string; available: boolean; state?: EngageState; message: string }
export interface EngageAccountIn { platform: string; canEngage: boolean }

/** Platforms with a comment adapter in the backend (replies and hides on the platform). */
export const ENGAGE_CAPABLE = ['youtube', 'instagram', 'facebook'] as const;

const NAME: Record<string, string> = { youtube: 'YouTube', instagram: 'Instagram', facebook: 'Facebook', tiktok: 'TikTok', linkedin: 'LinkedIn', x: 'X' };
export const platformName = (p: string): string => NAME[p] ?? p;

const HIDE_LABEL: Record<string, string> = { youtube: 'Hold for review on YouTube', instagram: 'Hide on Instagram', facebook: 'Hide on Facebook' };
/** The on-platform hide button's words, or null where the platform has no comment adapter. */
export const hideOnPlatformLabel = (p: string): string | null => HIDE_LABEL[p] ?? null;

export function engageState(p: EngagePlatformIn): EngageState {
  if (p.state) return p.state;
  if (p.available) return 'ready';
  return (ENGAGE_CAPABLE as readonly string[]).includes(p.platform) ? 'not-set-up' : 'not-available';
}

/**
 * Where one platform stands: 'ready' (an account may read comments),
 * 'allow' (connected for publishing, comment permission not given yet),
 * 'connect' (no account), 'soon' (Cue has not turned it on), 'not-available'.
 */
export type EngageStanding = 'ready' | 'allow' | 'connect' | 'soon' | 'not-available';

export function standing(p: EngagePlatformIn, accounts: readonly EngageAccountIn[]): EngageStanding {
  const s = engageState(p);
  if (s === 'not-available') return 'not-available';
  if (s === 'not-set-up') return 'soon';
  const mine = accounts.filter((a) => a.platform === p.platform);
  if (!mine.length) return 'connect';
  return mine.some((a) => a.canEngage) ? 'ready' : 'allow';
}

/** The inbox's top-level state across platforms: nothing turned on yet, nothing connected, or open (with or without permission yet). */
export function inboxGate(platforms: readonly EngagePlatformIn[], accounts: readonly EngageAccountIn[]): 'soon' | 'connect' | 'open' {
  const ready = platforms.filter((p) => engageState(p) === 'ready');
  if (!ready.length) return 'soon';
  return ready.some((p) => accounts.some((a) => a.platform === p.platform)) ? 'open' : 'connect';
}

/** "YouTube, Instagram or Facebook" from the platforms Cue can answer comments on here. */
export function namesOf(platforms: readonly string[], joiner = 'or'): string {
  const n = platforms.map(platformName);
  return n.length > 1 ? `${n.slice(0, -1).join(', ')} ${joiner} ${n[n.length - 1]}` : (n[0] ?? '');
}
