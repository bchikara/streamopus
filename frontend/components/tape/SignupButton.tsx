'use client';

import Link from 'next/link';
import { BTN_PRIMARY } from './ui';
import { useSignupHref } from './useSignupHref';

/** The landing's main action: lime, outlined, hard shadow. Keeps a referral code on the way to sign-up. */
export function SignupButton({ children, className = '' }: { children: React.ReactNode; className?: string }) {
  const href = useSignupHref();
  return <Link href={href} className={`${BTN_PRIMARY} !px-6 !py-3 !text-[16px] ${className}`}>{children}</Link>;
}
