import type { Metadata } from 'next';
import { EmbedPlayer } from '@/components/tape/embed/EmbedPlayer';

/**
 * /embed/<id>?autoplay=1&chat=0&t=90 — the embeddable player. Which sites may
 * frame it is set per embed by middleware.ts (CSP frame-ancestors from the
 * API); next.config.js leaves this path out of the app-wide "never framed".
 */
export const metadata: Metadata = { title: 'Cue player', robots: { index: false, follow: false } };

const opt = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);

export default async function Page({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const [{ id }, q] = await Promise.all([params, searchParams]);
  const t = Number(opt(q.t) ?? 0);
  const opts = {
    autoplay: opt(q.autoplay) === '1' || opt(q.autoplay) === 'true',
    chat: !(opt(q.chat) === '0' || opt(q.chat) === 'false'),
    start: Number.isFinite(t) && t > 0 ? Math.min(Math.floor(t), 86_400) : 0,
  };
  return <EmbedPlayer embedId={id} opts={opts} />;
}
