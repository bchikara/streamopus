'use client';

import { useApiData } from '@/lib/net/useApiData';
import { getData } from '@/lib/net/loadError';
import { LoadFailed } from '../states/LoadFailed';
import { LinesSkeleton } from '../states/Skeleton';
import { notSetUpLine } from '../states/NotSetUp';
import { Group, Row } from './parts';

/**
 * Which service runs transcription, translation, AI voices and audio enhance on this server
 * (backend GET /api/ai-providers). Reference: Linear and GitHub settings'
 * integrations list, one row per service with its state in plain words.
 * A feature without a provider reads as the calm "not set up" line in grey,
 * never red: nothing is broken, the owner adds the key later.
 */

type Kind = 'transcribe' | 'translate' | 'tts' | 'enhance';
interface Provider { kind: Kind; id: string; label: string; hosted: boolean; ready: boolean; reason?: string; note?: string }

const FEATURES: Record<Kind, { title: string; what: string; plural?: boolean }> = {
  transcribe: { title: 'Transcription', what: 'Transcription' },
  translate: { title: 'Translation', what: 'Translation' },
  tts: { title: 'AI voices', what: 'AI voices', plural: true },
  enhance: { title: 'Audio enhance', what: 'Audio enhance' },
};

const WHY: Record<string, string> = {
  'no-key': 'It needs its key on the server.',
  licence: 'The local service is for development only and is turned off on this server.',
  'unknown-provider': 'The server names a service Cue does not know.',
  unreachable: 'The local service is not answering.',
};

const isList = (b: Record<string, unknown>): Provider[] | undefined => (Array.isArray(b.providers) ? (b.providers as Provider[]) : undefined);

function line(p: Provider): string {
  const f = FEATURES[p.kind];
  if (!p.ready) return notSetUpLine(f.what, WHY[p.reason ?? ''] ?? undefined, f.plural);
  return `${p.label}${p.note ? `, ${p.note}` : ''}${p.hosted ? '' : ' (runs on this server)'}.`;
}

export function AiServicesSection() {
  const q = useApiData<Provider[]>('ai-providers', () => getData('/api/ai-providers', isList));
  if (!q.data && q.error) return <LoadFailed error={q.error} what="the AI services" onRetry={q.retry} />;
  if (!q.data) return <div className="rounded-[20px] border-[1.5px] border-[#E3E5E8] p-5"><LinesSkeleton label="Loading the AI services" lines={3} /></div>;
  return (
    <Group>
      {q.data.map((p) => (
        <Row key={p.kind} title={FEATURES[p.kind]?.title ?? p.kind} hint={line(p)}>
          <span data-testid={`ai-provider-${p.kind}`} className={`inline-flex items-center rounded-full border-[1.5px] px-3 py-1 text-[13px] font-medium ${p.ready ? 'border-black bg-[#C7F000] text-black' : 'border-[#E3E5E8] bg-[#F6F7F8] text-[#4A4E55]'}`}>
            {p.ready ? 'On' : 'Not set up'}
          </span>
        </Row>
      ))}
    </Group>
  );
}
