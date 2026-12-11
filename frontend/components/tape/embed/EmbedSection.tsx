'use client';

import { useState } from 'react';
import { Check, Code2, Copy, ExternalLink } from 'lucide-react';
import { useApiData } from '@/lib/net/useApiData';
import { loadEmbedSettings, saveEmbedSettings, type EmbedAccess, type EmbedSettings } from '@/lib/growth/api';
import { embedSnippet } from '@/lib/embed/snippet';
import { BTN_PRIMARY, BTN_SECONDARY, INPUT, SEGMENT, SEGMENTED } from '../ui';
import { Switch } from '../settings/parts';

/**
 * "Embed on your site" on the webinar page (stream-embed-player-chat).
 * YouTube's Share > Embed and StreamYard On-Air's embed: the code is the main
 * thing, with three plain options (start playing by itself, chat beside the
 * player, start the replay at a time) that rewrite it live, and one Copy.
 * Who can watch is a two-way choice; "Anyone" is greyed out with the reason
 * while tickets or the viewer watermark are on, because those need a known
 * viewer. Allowed sites default to any site; listing some locks the frame to
 * them (CSP frame-ancestors).
 */

function parseStart(v: string): number {
  const parts = v.trim().split(':').map((p) => Number(p));
  if (!v.trim() || parts.some((n) => !Number.isFinite(n) || n < 0)) return 0;
  return Math.floor(parts.reduce((s, n) => s * 60 + n, 0));
}

function Options({ e, title }: { e: EmbedSettings; title: string }) {
  const [autoplay, setAutoplay] = useState(false);
  const [chat, setChat] = useState(true);
  const [start, setStart] = useState('');
  const [copied, setCopied] = useState(false);
  const code = embedSnippet({ url: e.url, title, options: { autoplay, chat, start: parseStart(start) } });
  const copy = async () => {
    try { await navigator.clipboard.writeText(code); setCopied(true); window.setTimeout(() => setCopied(false), 2000); } catch { setCopied(false); }
  };
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-x-6 gap-y-2 text-[14px]">
        <label className="flex items-center gap-2"><input type="checkbox" checked={autoplay} onChange={(ev) => setAutoplay(ev.target.checked)} className="h-4 w-4 accent-[#C7F000]" /> Start playing by itself (muted)</label>
        <label className="flex items-center gap-2"><input type="checkbox" checked={chat} onChange={(ev) => setChat(ev.target.checked)} className="h-4 w-4 accent-[#C7F000]" /> Chat beside the player</label>
        <label className="flex items-center gap-2">Replay starts at <input value={start} onChange={(ev) => setStart(ev.target.value)} placeholder="0:00" aria-label="Replay start time" className={`${INPUT} !w-20 !py-1`} /></label>
      </div>
      <textarea readOnly value={code} rows={3} aria-label="Embed code" data-testid="embed-code" className={`${INPUT} font-mono text-[12px]`} onFocus={(ev) => ev.currentTarget.select()} />
      <div className="flex flex-wrap gap-2">
        <button type="button" onClick={() => void copy()} className={BTN_PRIMARY}>{copied ? <><Check size={15} /> Copied</> : <><Copy size={15} /> Copy code</>}</button>
        <a href={e.url} target="_blank" rel="noopener" className={BTN_SECONDARY}><ExternalLink size={15} /> Preview</a>
      </div>
    </div>
  );
}

function Sites({ e, onSave }: { e: EmbedSettings; onSave: (domains: string[]) => Promise<string | null> }) {
  const [value, setValue] = useState(e.domains.join(', '));
  const [note, setNote] = useState('');
  const save = async () => {
    const r = await onSave(value.split(/[\s,]+/).filter(Boolean));
    setNote(r ?? (value.trim() ? 'Saved. Only these sites can show the player.' : 'Saved. Any site can show the player.'));
  };
  return (
    <div className="space-y-2">
      <p className="text-[15px] font-medium">Sites that may show it</p>
      <p className="text-[14px] text-[#4A4E55]">Leave empty for any site. List your sites (example.com, *.example.com) to keep the player off everyone else&apos;s.</p>
      <div className="flex flex-wrap gap-2">
        <input value={value} onChange={(ev) => setValue(ev.target.value)} placeholder="Any site" aria-label="Sites that may show the player" className={`${INPUT} min-w-0 flex-1`} />
        <button type="button" onClick={() => void save()} className={BTN_SECONDARY}>Save sites</button>
      </div>
      {note && <p role="status" className="text-[14px] text-[#4A4E55]">{note}</p>}
    </div>
  );
}

export function EmbedSection({ sessionId, title }: { sessionId: string; title: string }) {
  const { data, setData } = useApiData(`embed-settings:${sessionId}`, () => loadEmbedSettings(sessionId));
  const [note, setNote] = useState('');
  const save = async (patch: Partial<Pick<EmbedSettings, 'enabled' | 'access' | 'domains'>>): Promise<string | null> => {
    const r = await saveEmbedSettings(sessionId, patch).catch(() => 'Could not reach Cue. Try again.');
    if (typeof r === 'string') { setNote(r); return r; }
    setNote(''); setData({ webinar: true, embed: r });
    return null;
  };
  const e = data?.embed;
  return (
    <section aria-label="Embed on your site" className="space-y-3">
      <h2 className="text-[18px] font-semibold">Embed on your site</h2>
      <div className="space-y-5 rounded-[20px] border-[1.5px] border-black bg-white p-5">
        {!e ? (
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="max-w-[52ch] text-[15px] text-[#4A4E55]">Put this event&apos;s player on your own website: live with chat, then the replay. People who have not registered are sent to your registration page.</p>
            <button type="button" onClick={() => void save({ enabled: true })} className={BTN_PRIMARY} data-testid="embed-make"><Code2 size={16} /> Get embed code</button>
          </div>
        ) : (
          <>
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div role="radiogroup" aria-label="Who can watch from the embed" className={SEGMENTED}>
                {([['registration', 'Registered viewers'], ['public', 'Anyone']] as Array<[EmbedAccess, string]>).map(([id, label]) => (
                  <button key={id} type="button" role="radio" aria-checked={e.access === id} disabled={id === 'public' && Boolean(e.locked)} onClick={() => void save({ access: id })} className={`${SEGMENT} disabled:opacity-50`}>{label}</button>
                ))}
              </div>
              <span className="flex items-center gap-2 text-[14px]">Embedding on <Switch label="Embedding on" on={e.enabled} onChange={(on) => void save({ enabled: on })} /></span>
            </div>
            <p className="text-[14px] text-[#4A4E55]">{e.access === 'public' ? 'Anyone on your site can watch and chat under a name they choose.' : 'The player shows the event and a Register button; it never plays for someone who has not registered.'}{e.locked ? ` ${e.locked}` : ''}</p>
            <Options e={e} title={title} />
            <Sites e={e} onSave={(domains) => save({ domains })} />
          </>
        )}
        {note && <p role="status" className="text-[14px] text-[#C42A14]">{note}</p>}
      </div>
    </section>
  );
}
