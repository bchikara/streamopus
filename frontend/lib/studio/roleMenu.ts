/**
 * What the host's role menu on a People row offers (backend
 * utils/roleChange.ts holds the same rules and has the last word). Roles change
 * during a session but never while recording (Descript's Control Room); a
 * producer needs a real Cue account and a free producer seat on the plan.
 */

export type CrewRole = 'producer' | 'guest';

export interface ProducerSeats {
  readonly used: number;
  readonly limit: number;
  readonly enforced: boolean;
  readonly planName: string;
}

export interface RoleMenuInput {
  readonly role: CrewRole;
  readonly recording: boolean;
  /** Null while the server has not said yet. */
  readonly realAccount: boolean | null;
  readonly seats: ProducerSeats | null;
}

export type RoleMenuAction = 'producer' | 'guest' | 'copy-producer-link';

export interface RoleMenuItem {
  readonly action: RoleMenuAction;
  readonly label: string;
  readonly disabled: boolean;
  /** One short line under a disabled item: why. */
  readonly hint?: string;
}

export const RECORDING_HINT = 'Stop the recording to change roles';
export const NEEDS_ACCOUNT = 'Needs a Cue account';

export const seatsFull = (s: ProducerSeats | null): boolean => Boolean(s && s.enforced && s.used >= s.limit);

export function roleMenuItems(i: RoleMenuInput): RoleMenuItem[] {
  const blocked = i.recording ? RECORDING_HINT : undefined;
  if (i.role === 'producer') return [{ action: 'guest', label: 'Make guest', disabled: i.recording, hint: blocked }];
  if (i.realAccount === false) {
    return [
      { action: 'producer', label: 'Make producer', disabled: true, hint: NEEDS_ACCOUNT },
      { action: 'copy-producer-link', label: 'Copy producer link for them', disabled: false },
    ];
  }
  const full = seatsFull(i.seats);
  const hint = blocked ?? (full && i.seats ? `Producer limit reached on the ${i.seats.planName} plan` : undefined);
  return [{ action: 'producer', label: 'Make producer', disabled: i.recording || full || i.realAccount === null, hint }];
}

/** The one line the person reads after the host changed their seat. */
export function roleNotice(role: CrewRole): string {
  return role === 'producer'
    ? 'The host made you a producer. You are off stage and not recorded; hold to talk.'
    : 'The host made you a guest. You are backstage until the host brings you on.';
}
