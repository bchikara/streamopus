/**
 * The host changing someone's seat mid-session (Descript's Control Room: roles
 * can change during a session, never while recording). Guest -> producer needs
 * a real Cue account (utils/producerSeat.ts) and a free producer seat on the
 * host's plan; producer -> guest always works outside a take.
 *
 * Pure, so the rules have their own check (utils/__checks__/role-change.check.ts).
 */

export type CrewRole = 'producer' | 'guest';

export interface ProducerCap {
  /** USAGE_ENFORCE: off in development, so the cap is only reported there. */
  readonly enforced: boolean;
  readonly limit: number;
  readonly planName: string;
}

export type Verdict =
  | { ok: true }
  | { ok: false; status: number; code: RoleChangeRefusal; message: string };

export type RoleChangeRefusal = 'not-host' | 'not-crew' | 'unchanged' | 'recording' | 'needs-account' | 'producer-limit';

export const RECORDING_MESSAGE = 'Roles can’t change while recording. Stop the recording first.';
export const NEEDS_ACCOUNT_MESSAGE = 'Producers need a Cue account. Send them the producer link to sign in.';

export const producerLimitMessage = (planName: string): string => `This show has reached its producer limit on the ${planName} plan`;

/**
 * May one more producer take a seat? `producersNow` counts the session's
 * producers without the person asking. With the cap not enforced it always
 * may (the limit is still reported to the host).
 */
export function producerCapVerdict(cap: ProducerCap, producersNow: number): Verdict {
  if (!cap.enforced || producersNow < cap.limit) return { ok: true };
  return { ok: false, status: 402, code: 'producer-limit', message: producerLimitMessage(cap.planName) };
}

export interface RoleChangeInput {
  readonly callerRole: 'host' | 'producer' | 'guest' | null;
  /** The person's seat now; null when they are not on the crew (or are the host). */
  readonly targetRole: CrewRole | null;
  readonly to: CrewRole;
  readonly recording: boolean;
  /** A real account: signed up, not the account-free guest identity a join link makes. */
  readonly realAccount: boolean;
  /** Producers on the session now, not counting the person. */
  readonly producersNow: number;
  readonly cap: ProducerCap;
}

const refuse = (status: number, code: RoleChangeRefusal, message: string): Verdict => ({ ok: false, status, code, message });

export function roleChangeVerdict(i: RoleChangeInput): Verdict {
  if (i.callerRole !== 'host') return refuse(403, 'not-host', 'Only the host can change someone’s role');
  if (!i.targetRole) return refuse(404, 'not-crew', 'That person is not on this session');
  if (i.targetRole === i.to) return refuse(409, 'unchanged', i.to === 'producer' ? 'They are already a producer' : 'They are already a guest');
  if (i.recording) return refuse(409, 'recording', RECORDING_MESSAGE);
  if (i.to === 'guest') return { ok: true };
  if (!i.realAccount) return refuse(403, 'needs-account', NEEDS_ACCOUNT_MESSAGE);
  return producerCapVerdict(i.cap, i.producersNow);
}
