'use client';

import Link from 'next/link';
import { FOCUS } from '../../ui';
import { ApiKeys } from './ApiKeys';
import { Webhooks } from './Webhooks';

/**
 * Settings > Developer: API keys, then webhooks, then a pointer to the docs
 * (Vercel and Linear keep keys and webhooks on one settings page with the
 * docs a link away).
 */
export function DeveloperSection() {
  return (
    <div className="space-y-10">
      <ApiKeys />
      <Webhooks />
      <p className="text-[14px] text-[#4A4E55]">
        How to call the API, check signatures and page through lists: <Link href="/developers" className={`font-medium text-black underline ${FOCUS}`}>Cue API docs</Link>.
      </p>
    </div>
  );
}
