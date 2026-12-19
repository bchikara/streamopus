import Link from 'next/link';
import type { LegalSection } from './LegalPage';

/**
 * The refund policy in plain words (Basecamp's billing pages: short, no
 * small print, the way out stated before the way in). What Cue does today is
 * stated as fact; the refund terms themselves are a draft the owner has to
 * confirm (docs/OWNER_ACTIONS.md), and the page says so where it matters.
 */

export const OWNER_TO_CONFIRM = 'Owner to confirm terms';

const Pending = () => (
  <span className="ml-1 inline-block rounded-full bg-[#F6F7F8] px-2 py-0.5 align-middle text-[13px] font-semibold text-black ring-1 ring-[#C9CDD2]">{OWNER_TO_CONFIRM}</span>
);

export const REFUNDS_SUMMARY = (
  <p>
    Cancel in one step whenever you like and you are not charged again. We email you before every renewal. Ending a plan never deletes
    your work. Refunds are handled by a person who reads your request; the exact terms below are still a draft.<Pending />
  </p>
);

export const REFUNDS: readonly LegalSection[] = [
  {
    id: 'cancel', title: 'Cancelling', body: (
      <>
        <p>Open Settings, Plan &amp; billing, and press Cancel plan. There is one optional question and no chat to get through. Your plan keeps working until the end of the period you already paid for, then your account becomes read-only: you can still watch and download everything you made.</p>
        <p>Changed your mind? Press Reactivate before that date and nothing changes.</p>
      </>
    ),
  },
  {
    id: 'reminders', title: 'Before we charge you', body: (
      <p>We email you before every renewal with the amount, the date and a link to cancel: 7 days ahead for yearly plans and 3 days ahead for monthly plans. The free trial needs no card, so it never turns into a charge by itself: when it ends without a plan, the account becomes read-only.</p>
    ),
  },
  {
    id: 'refunds', title: 'Refunds', body: (
      <>
        <p>Draft terms, not yet confirmed:<Pending /></p>
        <ul>
          <li>A first payment for a plan: a full refund if you ask within 14 days of paying.</li>
          <li>A yearly renewal you meant to cancel: a refund of the unused months if you ask within 14 days of the renewal.</li>
          <li>Anything we got wrong, such as a double charge: always refunded in full.</li>
        </ul>
        <p>To ask, write to us from the <Link href="/contact">contact page</Link> or the support chat in the app. A person answers.</p>
      </>
    ),
  },
  {
    id: 'failed', title: 'Failed payments', body: (
      <p>If a payment does not go through, we email you and your plan keeps working for a grace period while you update your card. Only after that does the account become read-only (watch and download only), and we email you again when it does. Nothing you made is deleted because a payment failed.</p>
    ),
  },
  {
    id: 'ai', title: 'AI use', body: (
      <p>Paid plans include a monthly amount of AI processing. Only results you receive count: a transcript, an AI read or a draft that fails or comes back unusable is never counted against your plan. Monthly amounts do not expire part way through a month, and a cancelled plan keeps its amounts until it ends.</p>
    ),
  },
  {
    id: 'content', title: 'Your content', body: (
      <p>Your recordings, edits and clips stay in your account when a plan ends or is downgraded. A lower plan may stop new uploads past its storage, but it never removes what you have. You can download everything at any time from Settings, Privacy &amp; data, Download all my content. If Cue ever had to remove anything for plan reasons, we would warn you first by email and in the app and offer that download.</p>
    ),
  },
];
