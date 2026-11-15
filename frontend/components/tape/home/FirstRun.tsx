'use client';

import Link from 'next/link';

/**
 * Home with no shows yet: one calm line and one button. The earlier card (an
 * illustration, a lime "sample episode" banner, three numbered steps with
 * three button styles, one pointing at clip features that are not real yet)
 * was too much for an empty page (owner, 2026-11-12).
 */

const FOCUS = 'focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-black';

export function FirstRun({ onRecord }: { onRecord: () => void }) {
  return (
    <section aria-label="Get started" className="flex flex-wrap items-center justify-between gap-4 rounded-[24px] bg-[#F6F7F8] px-6 py-6 sm:px-8">
      <div className="min-w-0">
        <h2 className="font-tape-display text-[24px] font-medium leading-tight">No shows yet</h2>
        <p className="mt-1 text-[15px] text-[#4A4E55]">Record a 30 second test to check your camera and mic. Or <Link href="/dashboard/schedule?book=1" className={`font-medium text-black underline underline-offset-4 ${FOCUS}`}>book a time with a guest</Link>.</p>
      </div>
      <button type="button" onClick={onRecord} className={`shrink-0 rounded-full border-2 border-black bg-[#C7F000] px-5 py-2.5 text-[15px] font-semibold text-black shadow-[0_4px_0_0_#000] transition-[transform,box-shadow] active:translate-y-[3px] active:shadow-[0_1px_0_0_#000] ${FOCUS}`}>
        Record a test
      </button>
    </section>
  );
}
