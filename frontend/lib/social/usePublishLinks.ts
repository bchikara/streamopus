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

const DROP = ['post', 'reconnect', 's', 'connected', 'name', 'platform', 'error', 'result'];

export function usePublishLinks(names?: (platform: string | null) => string | undefined) {
  const params = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();
  const [post] = useState(() => params.get('post'));
  const [account] = useState(() => params.get('reconnect'));
  const [back] = useState(() => ({ s: params.get('s'), platform: params.get('platform'), result: params.get('result') }));
  // The account's name is looked up in the accounts the page loaded, never read from the address.
  const resolved = resolvedLine(back, names ? names(back.platform) : undefined);

  useEffect(() => {
    if (!DROP.some((k) => params.has(k))) return;
    const keep = new URLSearchParams(params.toString());
    DROP.forEach((k) => keep.delete(k));
    const q = keep.toString();
    router.replace(q ? `${pathname}?${q}` : pathname, { scroll: false });
  }, [params, pathname, router]);

  return { post, account, resolved };
}
