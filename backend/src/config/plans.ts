/**
 * What each plan includes: the single source of truth for prices, hour caps
 * and features (owner decision 2026-12-19, docs/PRICING.md). Change them
 * here; the pricing page, Settings > Plan, the upgrade dialogs and every
 * server gate read these numbers.
 *
 * There is no free plan. Every new account starts a 14-day trial of the whole
 * product (TRIAL below, no card); after it, an account that has not paid is
 * read-only (the `free` row: sign in, watch, download, nothing that costs
 * money). Guests who join someone's show or meeting never need a plan.
 *
 * Hour caps come from reports/Cue infrastructure cost at scale.md (managed
 * stack as built, 1,000 users): a live hour costs about $1.00 (video data and
 * mixing, two thirds of a heavy user's $15), a recorded hour Cue processes
 * about $0.35 (transcription, clip renders, AI), storage $0.0185 per GB-month.
 * With every cap used in full, each paid plan keeps about 45% gross margin at
 * its monthly price (Creator $15.4 of $29, Pro $26.6 of $49, Business $53 of
 * $99), and about 60% once the report's video cuts land (browser-mixed
 * restream, self-hosted video router). Typical use is far below the caps.
 */

/** `free` is the read-only state after a trial without paying (no plan is sold under that name); `trial` is the 14-day trial. */
export type PlanId = 'free' | 'trial' | 'creator' | 'pro' | 'business';

export interface Plan {
  id: PlanId;
  name: string;
  /** Price per month in US dollars, billed monthly. */
  price: number;
  /** Price per month in US dollars when billed yearly (0 on the trial and read-only). */
  yearlyMonthly: number;
  /** Recording hours per month: hours Cue records and processes (transcripts, moments, clips). Shown as "recording hours". */
  aiHours: number;
  /** Live hours per month: hours streamed live to platforms or a webinar audience. Shown as "live hours". */
  streamHours: number;
  /** Everything stored: recordings, uploads, clips. */
  storageGb: number;
  /** AI writing (titles, descriptions) per month, as estimated model cost in US dollars. */
  aiWritingUsd: number;
  /**
   * Ask Cue agent tasks per month (services/agent/budget.ts), shown as "tasks left". A task also
   * spends from aiWritingUsd (same pool, meter `agent`), so the pool still bounds cost. Suggested
   * numbers, OWNER SIGN-OFF PENDING (docs/PRICING.md). Refused only when USAGE_ENFORCE is on.
   */
  agentTasks: number;
  /** Producer seats per session. Refused only when USAGE_ENFORCE is on, like the other limits. */
  producers: number;
  /**
   * The server's backup copy of each person in a take (services/backupCopy/). It runs a LiveKit egress
   * per person for the whole take, the costliest thing a take does on the server. Refused only when
   * USAGE_ENFORCE is on.
   */
  backupCopy: boolean;
  /** Teammates a workspace may hold besides its owner, invites still waiting included. Refused only when USAGE_ENFORCE is on. */
  members: number;
  /**
   * Largest file imported from a link (Add recordings > From a link), in GB; the
   * server's UPLOAD_MAX_GB still caps it. Applies always: the server downloads it.
   */
  urlImportGb: number;
  /**
   * The largest picture and the fastest frame rate each person records at. 4K and 60 fps are the heavy
   * ones (a 4K 60 fps hour is about 14 GB before assembly). The browser greys out what the plan does not
   * include, only when USAGE_ENFORCE is on.
   */
  maxQuality: '1080p' | '4k';
  maxFps: 30 | 60;
  /** Minutes of AI avatar video per month (services/aiAvatar/). A hosted avatar minute costs a few dollars wholesale. */
  avatarMinutes: number;
  /**
   * Version history: automatic versions are kept this many days (utils/versionThin.ts) and each document
   * keeps at most this many named versions. Applies always: it bounds what Cue stores.
   */
  versionDays: number;
  namedVersions: number;
  /** Exports in ProRes 422 and DNxHR (services/export/proCodecLimits.ts). Refused only when USAGE_ENFORCE is on. */
  proCodecs: boolean;
  /** Clipper, Publisher and Engager may run on autopilot (Pro and Business; the trial includes it). */
  autopilot: boolean;
  /** Webinars with a registration page and a view-only audience (Business; the trial includes it). */
  webinars: boolean;
  /** Meetings past SMALL_MEETING_MAX people (Business; the trial includes it). */
  largeMeetings: boolean;
  /**
   * The most people in one meeting at once, host included (services/billing/meetingSeats.ts),
   * set by the plan of the meeting's payer (its show's workspace owner, else its host), never a
   * guest's. The host and co-hosts always get in; anyone else past it is told "This meeting is
   * full". Refused only when USAGE_ENFORCE is on. Numbers pending owner sign-off (docs/PRICING.md).
   */
  meetingMaxParticipants: number;
  /**
   * The most people changing one edit at the same time (co-editing seats, utils/editSeats.ts),
   * set by the plan of the edit's payer (its show's workspace owner, else its maker). The next
   * editor opens it view-only with one line and gets a seat when one frees; viewers never count.
   * Refused only when USAGE_ENFORCE is on. Measured in docs/COEDIT_LOAD.md; numbers pending
   * owner sign-off (docs/PRICING.md).
   */
  editorsPerEdit: number;
  /** White label and a custom domain (config/whiteLabelPlans.ts applies it; this field is what the pricing page shows). */
  whiteLabel: boolean;
  /** Exports end with the "Made with Cue" card and public pages carry the badge, whatever the badge setting (trial and read-only). */
  watermark: boolean;
  /** Recording, going live, exports, publishing, AI jobs and invites are refused: the read-only state after a trial. */
  readOnly: boolean;
}

export const PLANS: Record<PlanId, Plan> = {
  free: { id: 'free', name: 'Read-only', price: 0, yearlyMonthly: 0, aiHours: 0, streamHours: 0, storageGb: 20, aiWritingUsd: 0, agentTasks: 0, producers: 1, backupCopy: false, members: 0, urlImportGb: 0, maxQuality: '1080p', maxFps: 30, avatarMinutes: 0, versionDays: 7, namedVersions: 10, proCodecs: false, autopilot: false, webinars: false, largeMeetings: false, meetingMaxParticipants: 10, editorsPerEdit: 3, watermark: true, readOnly: true, whiteLabel: false },
  trial: { id: 'trial', name: 'Trial', price: 0, yearlyMonthly: 0, aiHours: 5, streamHours: 3, storageGb: 20, aiWritingUsd: 1, agentTasks: 8, producers: 3, backupCopy: true, members: 2, urlImportGb: 5, maxQuality: '4k', maxFps: 30, avatarMinutes: 1, versionDays: 14, namedVersions: 20, proCodecs: true, autopilot: true, webinars: true, largeMeetings: true, meetingMaxParticipants: 100, editorsPerEdit: 10, watermark: true, readOnly: false, whiteLabel: false },
  creator: { id: 'creator', name: 'Creator', price: 29, yearlyMonthly: 24, aiHours: 10, streamHours: 10, storageGb: 100, aiWritingUsd: 3, agentTasks: 25, producers: 1, backupCopy: true, members: 1, urlImportGb: 10, maxQuality: '1080p', maxFps: 30, avatarMinutes: 5, versionDays: 30, namedVersions: 50, proCodecs: false, autopilot: false, webinars: false, largeMeetings: false, meetingMaxParticipants: 10, editorsPerEdit: 3, watermark: false, readOnly: false, whiteLabel: false },
  pro: { id: 'pro', name: 'Pro', price: 49, yearlyMonthly: 39, aiHours: 20, streamHours: 15, storageGb: 250, aiWritingUsd: 8, agentTasks: 70, producers: 3, backupCopy: true, members: 3, urlImportGb: 20, maxQuality: '4k', maxFps: 60, avatarMinutes: 20, versionDays: 90, namedVersions: 100, proCodecs: true, autopilot: true, webinars: false, largeMeetings: false, meetingMaxParticipants: 25, editorsPerEdit: 10, watermark: false, readOnly: false, whiteLabel: false },
  business: { id: 'business', name: 'Business', price: 99, yearlyMonthly: 79, aiHours: 40, streamHours: 30, storageGb: 500, aiWritingUsd: 25, agentTasks: 200, producers: 10, backupCopy: true, members: 10, urlImportGb: 50, maxQuality: '4k', maxFps: 60, avatarMinutes: 60, versionDays: 365, namedVersions: 100, proCodecs: true, autopilot: true, webinars: true, largeMeetings: true, meetingMaxParticipants: 300, editorsPerEdit: 25, watermark: false, readOnly: false, whiteLabel: true },
};

/** The plans that can be bought, in order. */
export const PAID_PLAN_IDS = ['creator', 'pro', 'business'] as const;

/**
 * The trial and what follows it. The trial's caps (`PLANS.trial`) count over
 * the whole trial, not per calendar month. After a trial without payment the
 * account is read-only; its files are kept at least `keepDays`, then (only
 * when READONLY_CLEANUP is on) moved to the Trash, with an email `warnDays`
 * before, where the Trash's own 30 days apply (utils/trashRules.ts).
 */
export const TRIAL = { days: 14, keepDays: 90, warnDays: 7 } as const;

/**
 * Meetings up to this many people are on every plan (the smallest `meetingMaxParticipants`);
 * "large meetings" (`largeMeetings`: Business, and the trial) hold 100 or more.
 */
export const SMALL_MEETING_MAX = 10;

/**
 * Migration (2026-12-19, docs/PRICING.md): accounts made before trials
 * existed have no trial dates. A paying account (live subscription, a plan
 * set by staff, or a comp) keeps its plan. Any other existing account gets a
 * full 14-day trial that starts the first time it signs in after this
 * release (services/lifecycle/activity.ts), so nobody's clock runs out while
 * they are away; until then it counts as a trial with all 14 days left.
 */
export const planOf = (id: unknown): Plan => PLANS[(typeof id === 'string' && id in PLANS ? id : 'free') as PlanId];
