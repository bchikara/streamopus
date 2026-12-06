'use client';

import { useEffect, useState } from 'react';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { resolvedLine } from './healthWords';

/**
 * What a link into Publish asks for (notifications, emails, the return from a
 * platform's sign-in): `?post=<id>` highlights a post, `?reconnect=<id>` an
 * account's health row, `?s=reconnected&...` the resolved line. Read once on
 * arrival, then the address is cleaned (router.replace) so a reload does not
 * show them again; the tab, if any, stays.
 */

const DROP = ['post', 'reconnect', 's', 'connected', 'name', 'platform', 'error'];

export function usePublishLinks() {
  const params = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();
  const [post] = useState(() => params.get('post'));
  const [account] = useState(() => params.get('reconnect'));
  const [resolved] = useState(() => resolvedLine({
    s: params.get('s'), connected: params.get('connected'), name: params.get('name'), platform: params.get('platform'), error: params.get('error'),
  }));

  useEffect(() => {
    if (!DROP.some((k) => params.has(k))) return;
    const keep = new URLSearchParams(params.toString());
    DROP.forEach((k) => keep.delete(k));
    const q = keep.toString();
    router.replace(q ? `${pathname}?${q}` : pathname, { scroll: false });
  }, [params, pathname, router]);

  return { post, account, resolved };
}
