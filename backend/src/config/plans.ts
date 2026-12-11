/**
 * What each plan includes per calendar month. Draft numbers for the owner to
 * set (2026-11-15): they follow the cost estimate (about $1.5-3 of AI per
 * recorded hour, $0.6-1.5 per streamed hour, $15 per TB stored) so a plan's
 * usage stays well under its price. Change them here; nothing else hard-codes
 * them. Billing (Stripe) will set User.plan; until then everyone is on free.
 */

export type PlanId = 'free' | 'creator' | 'pro' | 'business';

export interface Plan {
  id: PlanId;
  name: string;
  /** Monthly price in US dollars, shown on the usage page. */
  price: number;
  /** Recording hours AI may process (transcripts, moments, clips). */
  aiHours: number;
  /** Hours streamed live to platforms. */
  streamHours: number;
  /** Everything stored: recordings, uploads, clips. */
  storageGb: number;
  /** AI writing (titles, descriptions) per month, as estimated model cost in US dollars. */
  aiWritingUsd: number;
  /**
   * Producer seats per session (draft numbers, 2026-11-25; Free raised to 1 by the owner: Free 1, Creator 1,
   * Pro 3, Business 10). Refused only when USAGE_ENFORCE is on, like the other limits.
   */
  producers: number;
  /**
   * The server's backup copy of each person in a take (services/backupCopy/). Off on Free (2026-11-25):
   * it runs a LiveKit egress per person for the whole take, the costliest thing a take does on the server.
   * Like the other limits, refused only when USAGE_ENFORCE is on.
   */
  backupCopy: boolean;
  /**
   * Teammates a workspace on this plan may hold besides its owner, invites still
   * waiting included (draft numbers, 2026-11-25: Free 1, Creator 2, Pro 5,
   * Business 20). Refused only when USAGE_ENFORCE is on, like the other limits.
   */
  members: number;
  /**
   * Largest file imported from a link (Add recordings > From a link), in GB; the
   * server's UPLOAD_MAX_GB still caps it. Applies always: the server downloads it.
   */
  urlImportGb: number;
  /**
   * The largest picture and the fastest frame rate each person records at
   * (draft numbers, 2026-11-25: Free 1080p at 30 fps, Creator 4K at 30, Pro and
   * Business 4K at 60). 4K and 60 fps are the heavy ones: a 4K 60 fps hour is
   * about 14 GB before assembly. The browser greys out what the plan does not
   * include, only when USAGE_ENFORCE is on, like the other limits.
   */
  maxQuality: '1080p' | '4k';
  maxFps: 30 | 60;
  /**
   * Minutes of AI avatar video per month (services/aiAvatar/; draft numbers,
   * 2026-12-01, for the owner to set): Free none, Creator 5, Pro 20,
   * Business 60. A hosted avatar minute costs a few dollars wholesale, so these
   * stay small. Refused only when USAGE_ENFORCE is on, like the other limits.
   */
  avatarMinutes: number;
  /**
   * Version history (collab-versions; draft numbers, 2026-12-10, for the owner
   * to set): automatic versions of setups, edits, posts and webinar pages are
   * kept this many days (thinned as they age, utils/versionThin.ts), and each
   * document keeps at most this many named versions. Restoring never deletes.
   * Applies always: it bounds what Cue stores (docs/legal/DATA_RETENTION.md).
   */
  versionDays: number;
  namedVersions: number;
  /**
   * Exports in the editing codecs, ProRes 422 and DNxHR (rec-pro-codecs; draft, 2026-12-11, for the owner to
   * set): Pro and Business. Each is 20 to 50 times the size of an H.264 file and slower to make and store.
   * Refused only when USAGE_ENFORCE is on, like the other limits (services/export/proCodecLimits.ts).
   */
  proCodecs: boolean;
}

export const PLANS: Record<PlanId, Plan> = {
  free: { id: 'free', name: 'Free', price: 0, aiHours: 2, streamHours: 2, storageGb: 5, aiWritingUsd: 0.5, producers: 1, backupCopy: false, members: 1, urlImportGb: 2, maxQuality: '1080p', maxFps: 30, avatarMinutes: 0, versionDays: 7, namedVersions: 10, proCodecs: false },
  creator: { id: 'creator', name: 'Creator', price: 29, aiHours: 10, streamHours: 20, storageGb: 100, aiWritingUsd: 3, producers: 1, backupCopy: true, members: 2, urlImportGb: 10, maxQuality: '4k', maxFps: 30, avatarMinutes: 5, versionDays: 30, namedVersions: 50, proCodecs: false },
  pro: { id: 'pro', name: 'Pro', price: 59, aiHours: 30, streamHours: 60, storageGb: 500, aiWritingUsd: 8, producers: 3, backupCopy: true, members: 5, urlImportGb: 20, maxQuality: '4k', maxFps: 60, avatarMinutes: 20, versionDays: 90, namedVersions: 100, proCodecs: true },
  business: { id: 'business', name: 'Business', price: 99, aiHours: 100, streamHours: 200, storageGb: 2000, aiWritingUsd: 25, producers: 10, backupCopy: true, members: 20, urlImportGb: 50, maxQuality: '4k', maxFps: 60, avatarMinutes: 60, versionDays: 365, namedVersions: 100, proCodecs: true },
};

export const planOf = (id: unknown): Plan => PLANS[(typeof id === 'string' && id in PLANS ? id : 'free') as PlanId];
