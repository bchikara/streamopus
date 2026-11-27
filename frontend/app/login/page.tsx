'use client';

import { useEffect } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { safeRedirect } from '@/lib/auth/safeRedirect';

// `/login` is a legacy alias. `/signin` is the canonical auth route; this
// redirects there, preserving any `redirect` deep-link target.
export default function LoginRedirect() {
  const router = useRouter();
  const searchParams = useSearchParams();

  useEffect(() => {
    const redirect = safeRedirect(searchParams.get('redirect'), '');
    const target = redirect ? `/signin?redirect=${encodeURIComponent(redirect)}` : '/signin';
    router.replace(target);
  }, [router, searchParams]);

  return null;
}
