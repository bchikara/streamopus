import type { ISocialAccount } from '../../models/SocialAccount';
import type { ISocialPost } from '../../models/SocialPost';
import type { PlatformStatus, SocialConfig } from './config';
import type { PlatformRules } from './platformLimits';
import type { Checked } from './postRules';
import type { PollResult, StepDeps } from './platformSteps';
import type { PublishSource } from './sources';
import type { DisclosureSupport } from './aiDisclosure';

/**
 * One publishing platform behind one interface, so the composer, the
 * scheduler and the publish queue never branch on a platform name. A
 * platform is available only when an adapter is registered for it and its
 * credentials are on the server; the rest are listed as "not available yet"
 * (never faked). YouTube, TikTok, Instagram, Facebook, LinkedIn and X are
 * registered in platformRegistry.ts; another platform = one more adapter.
 * Twitch is connected for going live only and is never a publish adapter.
 */

export interface BuildContext {
  src: PublishSource;
  /** When the post goes out (null: now). */
  at: Date | null;
  cfg: SocialConfig;
  /** The account posted to, for rules that depend on it (LinkedIn Company Pages, X's post length). */
  account?: Pick<ISocialAccount, 'platform' | 'organizations' | 'textLimit'>;
}

/** What a target adds to the post row (`{ youtube: {...} }`) and notes for the person. */
export interface Built { doc: Record<string, unknown>; notes: string[] }

export interface PostSummary {
  title: string;
  privacy: string;
  /** The fields as the composer sends them, so a waiting post can be edited. */
  fields: Record<string, unknown>;
}

export interface PlatformAdapter {
  /** Matches SocialAccount.platform and the key of its fields on the post and in a target. */
  id: string;
  name: string;
  /** What the post needs: every platform today takes a video. */
  needs: 'video' | 'text-or-video';
  rules: PlatformRules;
  /**
   * How the platform takes the AI label (aiDisclosure.ts): its API field, or
   * the caption line when it has none. Required, so a new adapter cannot be
   * registered without saying it (and __checks__/ai-disclosure.check.ts
   * asserts every registered one sends it).
   */
  disclosure: DisclosureSupport;
  status(cfg: SocialConfig): PlatformStatus;
  /** Checks one target's fields against the file and the review state; never touches the network. */
  build(input: unknown, ctx: BuildContext): Checked<Built>;
  /** True when the platform publishes at the chosen time itself (YouTube publishAt): Cue uploads at once. */
  publishesItself?(post: ISocialPost): boolean;
  upload(post: ISocialPost, acc: ISocialAccount, src: PublishSource, deps: StepDeps): Promise<void>;
  poll(post: ISocialPost, acc: ISocialAccount, deps: StepDeps): Promise<PollResult>;
  /** Deletes the published post on the platform (AI activity undo, platformRemove.ts). Absent: the platform's API cannot, or it is not wired. */
  remove?(post: ISocialPost, acc: ISocialAccount, deps: StepDeps): Promise<void>;
  /** How long the queue keeps checking after the upload before giving up (default 6 hours). */
  pollForMs?: number;
  /** Uploads to this platform running at once across every worker (default 16; publishSlots.ts). Each connected account also uploads one post at a time, so its daily caps are counted exactly. */
  maxParallelUploads?: number;
  summary(post: ISocialPost): PostSummary;
}

/**
 * Platforms people ask for. Each one without a registered adapter is listed
 * as "not available yet"; on this server all four are registered, so the
 * list only shows when an adapter is taken out (or in a registry built for a
 * check).
 */
export const PLANNED_PLATFORMS: ReadonlyArray<{ id: string; name: string }> = [
  { id: 'instagram', name: 'Instagram' },
  { id: 'facebook', name: 'Facebook' },
  { id: 'linkedin', name: 'LinkedIn' },
  { id: 'x', name: 'X' },
];

export interface PlatformInfo {
  id: string;
  name: string;
  /** 'ready': posts can go; 'not-set-up': built, no credentials here; 'not-available': no adapter on this server. */
  state: 'ready' | 'not-set-up' | 'not-available';
  needs?: PlatformAdapter['needs'];
  rules?: PlatformRules;
  /** The AI label: the API field (null: the caption line), and the choice it depends on. */
  disclosure?: Pick<DisclosureSupport, 'field' | 'onlyWhen' | 'captionKey'>;
}

export interface Registry {
  register(a: PlatformAdapter): void;
  get(id: string): PlatformAdapter | undefined;
  /** The adapter, or an error naming the platform as not available. */
  require(id: string): PlatformAdapter;
  all(): PlatformAdapter[];
  /** Every platform, registered or planned, with its state on this server. */
  info(cfg: SocialConfig): PlatformInfo[];
}

export class NotAvailableError extends Error {
  constructor(public platform: string) { super(`Publishing to ${platform} is not available yet.`); }
}

export function createRegistry(initial: PlatformAdapter[] = []): Registry {
  const map = new Map<string, PlatformAdapter>();
  const reg: Registry = {
    register: (a) => { map.set(a.id, a); },
    get: (id) => map.get(id),
    require: (id) => {
      const a = map.get(id);
      if (!a) throw new NotAvailableError(PLANNED_PLATFORMS.find((p) => p.id === id)?.name ?? id);
      return a;
    },
    all: () => [...map.values()],
    info: (cfg) => {
      const known: PlatformInfo[] = [...map.values()].map((a) => ({ id: a.id, name: a.name, state: a.status(cfg).setUp ? 'ready' : 'not-set-up', needs: a.needs, rules: a.rules,
        disclosure: { field: a.disclosure.field, captionKey: a.disclosure.captionKey, ...(a.disclosure.onlyWhen ? { onlyWhen: a.disclosure.onlyWhen } : {}) },
      }));
      const planned: PlatformInfo[] = PLANNED_PLATFORMS.filter((p) => !map.has(p.id)).map((p) => ({ ...p, state: 'not-available' }));
      return [...known, ...planned];
    },
  };
  for (const a of initial) reg.register(a);
  return reg;
}

/** How long until Cue should start sending a post (0: now). */
export function startDelayMs(post: ISocialPost, adapter: Pick<PlatformAdapter, 'publishesItself'> | undefined, now = Date.now()): number {
  if (!post.scheduledAt) return 0;
  if (adapter?.publishesItself?.(post)) return 0;
  return Math.max(0, post.scheduledAt.getTime() - now);
}
