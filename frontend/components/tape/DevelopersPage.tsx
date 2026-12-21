'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { tapeFontVars } from './fonts';
import { SiteFooter, SiteNav } from './SiteChrome';
import { CHIP, FOCUS } from './ui';
import { API_BASE_URL } from '@/lib/api-config';
import { EVENT_LABEL } from '@/lib/developer/view';

/**
 * Public API docs (/developers). Stripe's and Linear's API docs in short:
 * the few things everyone needs first (authenticate, errors, pages, limits,
 * retries, webhook signatures) as prose with one example each, then every
 * endpoint read live from the OpenAPI spec the server serves, so the list
 * cannot go stale.
 */

interface Op { method: string; path: string; summary: string; scope: string | null }

function opsOf(spec: unknown): Op[] {
  const paths = (spec as { paths?: Record<string, Record<string, { summary?: string; 'x-scope'?: string | null }>> })?.paths ?? {};
  return Object.entries(paths).flatMap(([path, ops]) => Object.entries(ops).map(([method, o]) => ({ method: method.toUpperCase(), path, summary: o.summary ?? '', scope: o['x-scope'] ?? null })));
}

function Code({ children }: { children: string }) {
  return <pre className="mt-3 overflow-x-auto rounded-[14px] bg-[#0E0F11] p-4 font-mono text-[13px] leading-relaxed text-[#F6F7F8]"><code>{children}</code></pre>;
}

function Part({ id, title, children }: { id: string; title: string; children: React.ReactNode }) {
  return (
    <section id={id} className="scroll-mt-24 border-t border-[#E3E5E8] pt-8">
      <h2 className="font-tape-display text-[28px] font-medium leading-tight">{title}</h2>
      <div className="mt-3 space-y-3 text-[16px] leading-relaxed text-[#2B2E33]">{children}</div>
    </section>
  );
}

const VERIFY = `import crypto from 'node:crypto';

// raw: the request body exactly as received (not re-serialised JSON)
function verify(raw, header, secret) {
  const parts = Object.fromEntries(header.split(',').map((p) => p.split('=')));
  const expected = crypto.createHmac('sha256', secret).update(\`\${parts.t}.\${raw}\`).digest('hex');
  const fresh = Math.abs(Date.now() / 1000 - Number(parts.t)) < 300;
  const given = String(parts.v1 ?? '');
  return fresh && given.length === expected.length && crypto.timingSafeEqual(Buffer.from(expected), Buffer.from(given));
}`;

function Endpoints() {
  const [ops, setOps] = useState<Op[] | null>(null);
  const [problem, setProblem] = useState(false);
  useEffect(() => {
    let alive = true;
    fetch(`${API_BASE_URL}/api/v1/openapi.json`).then((r) => r.json()).then((s: unknown) => { if (alive) setOps(opsOf(s)); }).catch(() => { if (alive) setProblem(true); });
    return () => { alive = false; };
  }, []);
  if (problem) return <p className="text-[15px] text-[#4A4E55]">The endpoint list could not be loaded. The spec is at <code className="font-mono">/api/v1/openapi.json</code>.</p>;
  if (!ops) return <p className="text-[15px] text-[#6B6F76]">Loading endpoints…</p>;
  return (
    <ul className="tape-list divide-y divide-[#E3E5E8] rounded-[20px] border-[1.5px] border-black bg-white">
      {ops.map((o) => (
        <li key={`${o.method} ${o.path}`} className="flex flex-wrap items-baseline gap-x-3 gap-y-1 px-5 py-3">
          <span className="w-16 shrink-0 font-mono text-[13px] font-semibold">{o.method}</span>
          <code className="font-mono text-[14px]">/api/v1{o.path}</code>
          {o.scope && <span className={CHIP}>{o.scope}</span>}
          <span className="basis-full pl-[76px] text-[14px] text-[#4A4E55] max-sm:pl-0">{o.summary}</span>
        </li>
      ))}
    </ul>
  );
}

export function DevelopersPage() {
  return (
    <main className={`${tapeFontVars} min-h-screen overflow-x-clip bg-white font-tape text-black antialiased`}>
      <SiteNav />
      <article className="mx-auto max-w-[820px] space-y-10 px-5 pb-28 pt-12 sm:px-8 sm:pt-20">
        <header>
          <h1 className="font-tape-display text-[clamp(2.4rem,5vw,4.2rem)] font-medium leading-[1] tracking-[-0.03em]">Cue API</h1>
          <p className="mt-4 text-[18px] leading-relaxed text-[#2B2E33]">Read your shows, sessions, recordings, transcripts, clips and posts, schedule posts from clips, and get webhooks when work is ready. Version 1, REST and JSON.</p>
          <p className="mt-3 text-[15px] text-[#4A4E55]">Make a key in <Link href="/dashboard/settings?s=developer" className={`font-medium text-black underline ${FOCUS}`}>Settings &gt; Developer</Link>. The full spec: <a href={`${API_BASE_URL}/api/v1/openapi.json`} className={`font-medium text-black underline ${FOCUS}`}>OpenAPI 3.1</a>.</p>
        </header>
        <Part id="auth" title="Authenticate">
          <p>Send the key as a Bearer token. A key belongs to one workspace and only ever sees that workspace. It can do what its permissions allow and never more than the person who made it can do now: if they become a viewer it reads only; if they leave, it stops.</p>
          <Code>{'curl https://YOUR-CUE-API/api/v1/recordings \\\n  -H "Authorization: Bearer cue_live_..."'}</Code>
        </Part>
        <Part id="errors" title="Errors">
          <p>Every error has the same shape and an HTTP status that says what kind it is: 400 bad request, 401 key problem, 403 missing permission, 404 not in this workspace, 409 conflict, 422 Idempotency-Key reused, 429 too many requests.</p>
          <Code>{'{ "error": { "type": "permission_error", "code": "missing_scope",\n  "message": "This key does not have the clips:read permission.", "request_id": "..." } }'}</Code>
        </Part>
        <Part id="pages" title="Lists and pages">
          <p>Lists are newest first: <code className="font-mono">{'{ object: "list", data, has_more, next_cursor }'}</code>. Ask for the next page with <code className="font-mono">?starting_after=next_cursor</code>; <code className="font-mono">limit</code> is 1 to 100 (default 20).</p>
        </Part>
        <Part id="limits" title="Rate limits">
          <p>Each key may make a set number of requests a minute. Every answer carries <code className="font-mono">RateLimit-Limit</code>, <code className="font-mono">RateLimit-Remaining</code> and <code className="font-mono">RateLimit-Reset</code>; past the limit you get 429 with <code className="font-mono">Retry-After</code> in seconds.</p>
        </Part>
        <Part id="idempotency" title="Retrying safely">
          <p>Send an <code className="font-mono">Idempotency-Key</code> header (any unique string, such as a UUID) with every POST; it is required to schedule a post. Retrying with the same key within 24 hours returns the first answer and never acts twice.</p>
        </Part>
        <Part id="webhooks" title="Webhooks">
          <p>Add an endpoint in Settings &gt; Developer and pick events. Cue sends a JSON POST with <code className="font-mono">{'{ id, type, created, workspace_id, data }'}</code>, signed in the <code className="font-mono">Cue-Signature</code> header as <code className="font-mono">t=timestamp,v1=signature</code>: an HMAC-SHA256 of <code className="font-mono">timestamp.body</code> with the endpoint's signing secret. Answer with any 2xx within 10 seconds; anything else is retried over about two days (1 min, 5 min, 30 min, 2 h, 5 h, 10 h, 24 h). An endpoint that fails for three days is turned off. A retry, or Resend in the delivery log, sends the same event <code className="font-mono">id</code> again, so store the ids you have handled and skip repeats.</p>
          <div className="flex flex-wrap gap-1.5">{Object.entries(EVENT_LABEL).filter(([k]) => k !== 'ping').map(([k, v]) => <span key={k} className={CHIP} title={v}>{k}</span>)}</div>
          <Code>{VERIFY}</Code>
        </Part>
        <Part id="endpoints" title="Endpoints">
          <Endpoints />
        </Part>
      </article>
      <SiteFooter />
    </main>
  );
}
