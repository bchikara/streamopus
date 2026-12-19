'use client';

import { useEffect, useState } from 'react';

/**
 * The sign-up address for the public pages' "Start free trial" buttons. A visitor
 * who arrives with a referral (?ref=<8-char code>&via=badge|link|guest-end,
 * the growth loops' links and the /made-with-cue landing) keeps it on the way
 * to /signup, where the sign-up page records it. Anything else is dropped, so
 * the link never carries arbitrary text from the address bar.
 */
const REF = /^[a-z0-9]{8}$/;
const VIA = /^[a-z-]{1,16}$/;

export function signupHrefFrom(search: string): string {
  const q = new URLSearchParams(search);
  const ref = q.get('ref');
  if (!ref || !REF.test(ref)) return '/signup';
  const via = q.get('via');
  return `/signup?${new URLSearchParams({ ref, via: via && VIA.test(via) ? via : 'link' }).toString()}`;
}

export function useSignupHref(): string {
  const [href, setHref] = useState('/signup');
  useEffect(() => { setHref(signupHrefFrom(window.location.search)); }, []);
  return href;
}
