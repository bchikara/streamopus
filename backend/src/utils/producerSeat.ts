/**
 * Who may take a producer seat (owner, 2026-11-24: "for producer the link
 * authorization should be must"). Producers run the show, so the seat needs a
 * real Cue account: nobody signed out, and no account-free guest identity.
 *
 * Invites email the shared producer link. When the account's verified email is
 * on the invite list as a producer, the seat is "invited"; any other real
 * account may still use the shared link ("shared-link"), which the caller logs.
 * An unverified address never counts as the invited one.
 */

import { inviteMatchesAccount } from './authRules';

export interface ProducerCaller {
  readonly signedIn: boolean;
  readonly provider?: string;
  readonly email?: string;
  readonly emailVerified?: boolean;
}

export interface InviteEntry { readonly email: string; readonly role?: string }

export type ProducerSeat =
  | { allow: true; via: 'invite' | 'shared-link' }
  | { allow: false; status: 403; message: string };

export const PRODUCER_SIGN_IN_MESSAGE = 'Sign in to join as producer. Producers need a Cue account.';

/** The account's verified email is on the invite list as a producer. */
export function isInvitedProducer(caller: ProducerCaller, invitees: readonly InviteEntry[] | undefined): boolean {
  if (!caller.email || !caller.emailVerified || caller.provider === 'guest') return false;
  const email = caller.email;
  // inviteMatchesAccount: accounts stored under the old Gmail-normalised form still match.
  return Boolean(invitees?.some((i) => i.role === 'producer' && typeof i.email === 'string' && inviteMatchesAccount(i.email, email)));
}

export function producerSeat(caller: ProducerCaller, invitees: readonly InviteEntry[] | undefined): ProducerSeat {
  if (!caller.signedIn || caller.provider === 'guest') {
    return { allow: false, status: 403, message: PRODUCER_SIGN_IN_MESSAGE };
  }
  return { allow: true, via: isInvitedProducer(caller, invitees) ? 'invite' : 'shared-link' };
}
