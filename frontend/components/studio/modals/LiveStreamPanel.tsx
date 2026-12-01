'use client';

import { useState, useCallback, useRef, useEffect } from 'react';
import { Loader2, Plus, Trash2 } from 'lucide-react';
import { Modal } from '@/components/cue/Modal';
import { PLATFORMS, type Platform } from './liveStreamPlatforms';
import { logger } from '@/lib/logger';
import { STREAM_STARTED_EVENT, STREAM_STOPPED_EVENT } from '@/hooks/useLiveStatus';
import { SetupPicker, type SetupDestinationFull } from './SetupPicker';
import { GoLiveChecks, type PreflightInput } from './GoLiveChecks';
import { TestStream } from './TestStream';
import { apiOrigin } from '@/lib/api-config';
import { endedStreams, liveFromServer, runningStreams, type ServerRow, type ServerStream } from '@/lib/studio/liveState';
import { useServerLive } from './useServerLive';
import { HowToConnect } from '@/components/tape/help/HowToConnect';
import { streamGuideId } from '@/lib/help/connectGuideTypes';
import { endSignedIn, LiveDetails, prepareSignedIn, type SignedInRef } from './signedInLive';

// ─── Types ────────────────────────────────────────────────────────────────────

type StreamStatus = 'idle' | 'connecting' | 'live' | 'error';

/** Which canvas a destination gets: TikTok and Instagram are vertical by default (docs/setups/02, PRISM/Streamlabs dual output). */
type Format = 'landscape' | 'portrait' | 'square';
const FORMAT_LABEL: Record<Format, string> = { landscape: '16:9', portrait: '9:16', square: '1:1' };
const NEXT_FORMAT: Record<Format, Format> = { landscape: 'portrait', portrait: 'square', square: 'landscape' };
const defaultFormat = (p: string): Format => (p === 'tiktok' || p === 'instagram' ? 'portrait' : 'landscape');

interface Destination {
  id: string;
  platform: Platform;
  format: Format;
  label: string;
  rtmpUrl: string;
  streamKey: string;
  status: StreamStatus;
  enabled: boolean;
  error?: string;
  /** Read back from a stream already running (refresh, producer): its key stays on the server, so it can only be stopped. */
  fromServer?: boolean;
  /** Goes live by signing in: the address and key come from the platform at go-live (signedInLive.tsx). */
  signedIn?: SignedInRef;
  /** Where viewers watch it (signed-in), a help page for its error, a note that the title did not take. */
  watchUrl?: string;
  help?: string;
  note?: string;
}

/** Signed-in destinations not yet set up on the platform for this run. */
const toPrepare = (list: Destination[]): Destination[] => list.filter((d) => d.signedIn && !d.streamKey);

const PRESETS: Record<string, string> = Object.fromEntries(Object.entries(PLATFORMS).map(([k, v]) => [k, v.rtmpUrl]));

function serverDestination(row: ServerRow, i: number): Destination {
  const platform: Platform = row.platform in PLATFORMS ? (row.platform as Platform) : 'custom';
  return {
    id: `server-${row.egressId}-${i}`, platform, format: row.format,
    label: platform === 'custom' ? row.host || 'Custom RTMP' : PLATFORMS[platform].label,
    rtmpUrl: '', streamKey: '', status: row.status, enabled: true, fromServer: true,
  };
}

interface LiveStreamPanelProps {
  isOpen: boolean;
  onClose: () => void;
  sessionId?: string;
  roomName?: string;
  /** The setup the show is using (its scenes are live): picked automatically. */
  preferSetupId?: string;
  /** What the studio knows right now, for the checks before going live. */
  preflight?: PreflightInput;
}

// ─── Helpers ──────────────────────────────────────────────────────────────────

/** The configured API address (the page's host on port 8000 only worked in development). */
function apiBase(): string {
  return apiOrigin();
}

function authHeaders(): HeadersInit {
  const token = typeof window !== 'undefined' ? localStorage.getItem('token') : null;
  return {
    'Content-Type': 'application/json',
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
  };
}

async function apiFetch(path: string, init?: RequestInit) {
  const res = await fetch(`${apiBase()}${path}`, {
    ...init,
    credentials: 'include',
    headers: { ...authHeaders(), ...(init?.headers ?? {}) },
  });
  if (!res.ok) {
    const body = await res.json().catch(() => ({ error: res.statusText }));
    throw new Error(body.error || res.statusText);
  }
  return res.json();
}

// ─── Component ────────────────────────────────────────────────────────────────

export default function LiveStreamPanel({ isOpen, onClose, sessionId, roomName, preferSetupId, preflight }: LiveStreamPanelProps) {
  const [destinations, setDestinations] = useState<Destination[]>([]);
  const [showAddForm, setShowAddForm] = useState(false);
  const [isStreaming, setIsStreaming] = useState(false);
  const [globalError, setGlobalError] = useState<string | null>(null);

  const [newDest, setNewDest] = useState({
    platform: 'youtube' as Platform,
    label: '',
    rtmpUrl: '',
    streamKey: '',
  });

  // egressId is stored per-session (one composite egress covers all destinations)
  /** One running egress per canvas: a vertical destination gets its own 1080x1920 stream. */
  const egressIdRef = useRef<Partial<Record<Format, string>>>({});

  const effectiveRoom = roomName || sessionId || 'default-room';

  // The running stream comes from the server, not this dialog's memory (lib/studio/liveState.ts).
  const seenRef = useRef<Set<string>>(new Set());
  const handleServerStreams = useCallback((streams: ServerStream[]) => {
    const running = runningStreams(streams);
    running.forEach((s) => seenRef.current.add(s.egressId));
    const local = Object.values(egressIdRef.current).filter((x): x is string => Boolean(x));
    if (!local.length) {
      const live = liveFromServer(streams, PRESETS);
      if (!live.streaming) return;
      egressIdRef.current = live.egressIds;
      setIsStreaming(true);
      setDestinations(live.rows.map(serverDestination));
      return;
    }
    const ended = endedStreams(local, seenRef.current, running.map((s) => s.egressId));
    if (!ended.length) return;
    const formats = (Object.keys(egressIdRef.current) as Format[]).filter((f) => ended.includes(egressIdRef.current[f] ?? ''));
    formats.forEach((f) => { delete egressIdRef.current[f]; });
    setDestinations((prev) => prev.filter((d) => !(d.fromServer && formats.includes(d.format))).map((d) => (formats.includes(d.format) ? { ...d, status: 'idle' as StreamStatus } : d)));
    if (!Object.keys(egressIdRef.current).length) {
      setIsStreaming(false);
      setGlobalError('The stream has ended.');
    }
  }, []);
  useServerLive({ isOpen, room: effectiveRoom, onStreams: handleServerStreams });

  // Seed the panel with the platforms the host already chose at schedule time.
  // Session.streamDestinations is a list of platform names (no stream keys are
  // stored), so we pre-create a row per platform with an empty key — the host
  // only fills in the key rather than re-selecting platforms from scratch (MC-2).
  const seededRef = useRef(false);
  useEffect(() => {
    if (!isOpen || !sessionId || seededRef.current) return;
    seededRef.current = true;
    apiFetch(`/api/sessions/${sessionId}`)
      .then((data) => {
        if (typeof data?.session?.name === 'string') setTitle((t) => t || data.session.name);
        const saved: unknown = data?.session?.streamDestinations;
        if (!Array.isArray(saved) || saved.length === 0) return;
        const validPlatforms = saved.filter(
          (p): p is Platform => typeof p === 'string' && p in PLATFORMS,
        );
        if (validPlatforms.length === 0) return;
        setDestinations((prev) => {
          const existing = new Set(prev.map((d) => d.platform));
          const seeded = validPlatforms
            .filter((p) => !existing.has(p))
            .map((platform) => {
              const preset = PLATFORMS[platform];
              return {
                id: `seed-${platform}`,
                platform,
                format: defaultFormat(platform),
                label: preset.label,
                rtmpUrl: preset.rtmpUrl,
                streamKey: '',
                status: 'idle' as StreamStatus,
                enabled: false,
              };
            });
          return [...prev, ...seeded];
        });
      })
      .catch(() => {
        // Non-fatal: the host can still add destinations manually.
      });
  }, [isOpen, sessionId]);

  // A saved setup replaces the list: its destinations arrive ready, keys included.
  const OTHER_NAMES: Record<string, string> = { linkedin: 'LinkedIn', kick: 'Kick', custom: 'Custom RTMP' };
  const [setupName, setSetupName] = useState<string | null>(null);
  // The setup's 720p/1080p choice: the landscape stream is encoded at it (backend utils/egressEncoding.ts).
  const [quality, setQuality] = useState<'720p' | '1080p' | undefined>(undefined);
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const applySetup = (name: string, list: SetupDestinationFull[], setupQuality?: '720p' | '1080p') => {
    setSetupName(name);
    setQuality(setupQuality);
    setDestinations(list.map((d, i) => {
      const platform: Platform = d.platform in PLATFORMS ? (d.platform as Platform) : 'custom';
      const account = d.signedIn?.account;
      return {
        id: `setup-${i}-${Date.now()}`,
        platform,
        format: d.format ?? defaultFormat(d.platform),
        signedIn: d.signedIn,
        label: d.label || (account ? `${PLATFORMS[platform].label} · ${account.name}` : platform === 'custom' ? (OTHER_NAMES[d.platform] ?? 'Custom RTMP') : PLATFORMS[platform].label),
        rtmpUrl: d.url,
        streamKey: d.streamKey,
        status: 'idle' as StreamStatus,
        enabled: true,
      };
    }));
    setGlobalError(null);
    logger.info('Live panel filled from setup', { name, destinations: list.length });
  };

  // ─── Add destination ───────────────────────────────────────────────────────
  const handleAdd = () => {
    if (!newDest.streamKey.trim() && newDest.platform !== 'custom') return;
    const preset = PLATFORMS[newDest.platform];
    const dest: Destination = {
      id: `${Date.now()}-${Math.random().toString(36).slice(2)}`,
      platform: newDest.platform,
      format: defaultFormat(newDest.platform),
      label: newDest.label || preset.label,
      rtmpUrl: newDest.rtmpUrl || preset.rtmpUrl,
      streamKey: newDest.streamKey,
      status: 'idle',
      enabled: true,
    };
    setDestinations(prev => [...prev, dest]);
    setNewDest({ platform: 'youtube', label: '', rtmpUrl: '', streamKey: '' });
    setShowAddForm(false);
  };

  const setDestStatus = useCallback((id: string, status: StreamStatus, error?: string) => {
    setDestinations(prev => prev.map(d => d.id === id ? { ...d, status, error } : d));
  }, []);

  /** Signed-in destinations get their address and key from the platform; those that cannot go live say why and drop out. */
  const prepareEnabled = async (enabled: Destination[]): Promise<Destination[]> => {
    const pending = toPrepare(enabled);
    if (!pending.length) return enabled;
    const r = await prepareSignedIn(effectiveRoom, pending.map((d) => d.signedIn as SignedInRef), title, description);
    if (!r.ok) {
      pending.forEach((d) => setDestStatus(d.id, 'error', r.message));
      return enabled.filter((d) => !pending.includes(d));
    }
    const byId = new Map(r.results.map((x) => [x.destinationId, x]));
    const ready: Destination[] = [];
    for (const d of enabled) {
      const res = d.signedIn && !d.streamKey ? byId.get(d.signedIn.destinationId) : undefined;
      if (!res) { ready.push(d); continue; }
      const next: Destination = res.ok
        ? { ...d, rtmpUrl: res.url, streamKey: res.streamKey, watchUrl: res.watchUrl, note: res.note, help: undefined }
        : { ...d, status: 'error', error: res.message, help: res.help ?? (res.reconnect ? '/dashboard/settings?s=connected' : undefined) };
      setDestinations((prev) => prev.map((x) => (x.id === d.id ? next : x)));
      if (res.ok) ready.push(next);
    }
    return ready;
  };

  // ─── Go Live ───────────────────────────────────────────────────────────────
  const handleGoLive = async () => {
    const chosen = destinations.filter(d => d.enabled);
    if (!chosen.length) {
      setGlobalError('Enable at least one destination before going live.');
      return;
    }
    setGlobalError(null);
    setIsStreaming(true);
    chosen.forEach(d => setDestStatus(d.id, 'connecting'));
    const enabled = await prepareEnabled(chosen);
    if (!enabled.length) { setIsStreaming(false); setGlobalError('None of the destinations could go live. Each one says why.'); return; }

    const formats = Array.from(new Set(enabled.map(d => d.format)));
    const results = await Promise.all(formats.map(async (format) => {
      const group = enabled.filter(d => d.format === format);
      try {
        const data = await apiFetch('/api/livekit/egress/start', {
          method: 'POST',
          body: JSON.stringify({ roomName: effectiveRoom, format, quality, destinations: group.map(d => ({ url: d.rtmpUrl, streamKey: d.streamKey })) }),
        });
        egressIdRef.current[format] = data.egressId;
        group.forEach(d => setDestStatus(d.id, 'live'));
        return true;
      } catch (err) {
        group.forEach(d => setDestStatus(d.id, 'error', (err as Error).message));
        setGlobalError((err as Error).message);
        return false;
      }
    }));
    if (!results.some(Boolean)) {
      setIsStreaming(false);
      if (chosen.some((d) => d.signedIn)) void endSignedIn(effectiveRoom);
    } else window.dispatchEvent(new Event(STREAM_STARTED_EVENT));
  };

  // ─── Stop Live ─────────────────────────────────────────────────────────────
  const handleStopLive = async () => {
    const ids = Object.values(egressIdRef.current).filter((x): x is string => Boolean(x));
    if (!ids.length) return;
    try {
      // The studio's live chip must not read this as the stream dropping (hooks/useLiveStatus.ts).
      window.dispatchEvent(new Event(STREAM_STOPPED_EVENT));
      await Promise.all(ids.map((egressId) => apiFetch('/api/livekit/egress/stop', { method: 'POST', body: JSON.stringify({ egressId }) })));
    } catch (err) {
      setGlobalError((err as Error).message);
    } finally {
      egressIdRef.current = {};
      setIsStreaming(false);
      // A signed-in destination gets a new broadcast next time, so its address and key are dropped.
      setDestinations(prev => prev.filter(d => !d.fromServer).map(d => ({ ...d, status: 'idle', error: undefined, help: undefined, note: undefined, ...(d.signedIn ? { rtmpUrl: '', streamKey: '', watchUrl: undefined } : {}) })));
    }
  };

  // ─── Toggle single destination (while live — add/remove from egress) ───────
  const handleToggle = async (id: string) => {
    const dest = destinations.find(d => d.id === id);
    if (!dest || dest.fromServer) return;

    if (isStreaming && dest.signedIn && !dest.streamKey) {
      setGlobalError(`${dest.label} joins when you go live. End the stream and go live again to add it.`);
      return;
    }
    // Can't enable a destination that has no stream key (e.g. a seeded row).
    if (!dest.enabled && !dest.signedIn && !dest.streamKey.trim() && dest.platform !== 'custom') {
      setGlobalError(`Add a stream key for ${dest.label} before enabling it.`);
      return;
    }

    if (!isStreaming) {
      setGlobalError(null);
      setDestinations(prev => prev.map(d => d.id === id ? { ...d, enabled: !d.enabled } : d));
      return;
    }

    // While live: add or remove from the egress of this destination's canvas
    const egressId = egressIdRef.current[dest.format];
    if (!egressId) {
      if (dest.enabled) return;
      // First destination of this canvas while live: start its stream.
      setDestStatus(id, 'connecting');
      try {
        const data = await apiFetch('/api/livekit/egress/start', {
          method: 'POST',
          body: JSON.stringify({ roomName: effectiveRoom, format: dest.format, quality, destinations: [{ url: dest.rtmpUrl, streamKey: dest.streamKey }] }),
        });
        egressIdRef.current[dest.format] = data.egressId;
        setDestinations(prev => prev.map(d => d.id === id ? { ...d, enabled: true, status: 'live' } : d));
        window.dispatchEvent(new Event(STREAM_STARTED_EVENT));
      } catch (err) {
        setDestStatus(id, 'error', (err as Error).message);
      }
      return;
    }
    const fullUrl = dest.streamKey
      ? `${dest.rtmpUrl.replace(/\/$/, '')}/${dest.streamKey}`
      : dest.rtmpUrl;

    try {
      if (dest.enabled) {
        // Disable — remove from egress
        setDestStatus(id, 'connecting');
        await apiFetch('/api/livekit/egress/update', {
          method: 'POST',
          body: JSON.stringify({ egressId, removeUrls: [fullUrl] }),
        });
        setDestinations(prev => prev.map(d => d.id === id ? { ...d, enabled: false, status: 'idle' } : d));
      } else {
        // Enable — add to egress
        setDestStatus(id, 'connecting');
        await apiFetch('/api/livekit/egress/update', {
          method: 'POST',
          body: JSON.stringify({ egressId, addUrls: [fullUrl] }),
        });
        setDestinations(prev => prev.map(d => d.id === id ? { ...d, enabled: true, status: 'live' } : d));
      }
    } catch (err) {
      setDestStatus(id, 'error', (err as Error).message);
    }
  };

  const handleRemove = (id: string) => {
    if (isStreaming) return; // Can't remove while live
    setDestinations(prev => prev.filter(d => d.id !== id));
  };

  const liveCount = destinations.filter(d => d.status === 'live').length;
  const signedInNames = Array.from(new Set(destinations.filter((d) => d.enabled && d.signedIn).map((d) => PLATFORMS[d.platform].label.replace(/ Live$/, '')))).join(' and ');
  const enabledCount = destinations.filter(d => d.enabled).length;

  return (
    <Modal
      open={isOpen}
      onClose={onClose}
      title={isStreaming ? 'You are live' : 'Go live'}
      description={isStreaming ? `Streaming to ${liveCount} ${liveCount === 1 ? 'destination' : 'destinations'}. Recording carries on as normal.` : 'Pick where the show goes. Only people on stage are in the stream.'}
      maxWidth="max-w-lg"
    >
      <div className="max-h-[62vh] space-y-5 overflow-y-auto pr-1">
        {globalError && <p role="alert" className="rounded-[12px] border-[1.5px] border-[#FF3B1F] px-3 py-2 text-[13px] text-[#C42A14]">{globalError}</p>}

        {!isStreaming && preflight && <GoLiveChecks {...preflight} />}

        <SetupPicker disabled={isStreaming} onApply={applySetup} preferId={preferSetupId} active={setupName} />

        {!isStreaming && signedInNames && <LiveDetails title={title} description={description} onTitle={setTitle} onDescription={setDescription} platforms={signedInNames} />}

        <section className="space-y-2">
          <p className="text-[14px] font-semibold">Destinations</p>
          {destinations.length === 0 && !showAddForm && <p className="text-[13px] text-[#4A4E55]">{setupName ? 'This setup has no destinations yet.' : 'Pick a setup above, or add a destination for this show.'}</p>}
          {destinations.length > 0 && (
            <ul className="divide-y divide-black/10 overflow-hidden rounded-[16px] border-[1.5px] border-black">
              {destinations.map((dest) => (
                <DestinationRow key={dest.id} dest={dest} isStreaming={isStreaming}
                  onToggle={() => void handleToggle(dest.id)} onRemove={() => handleRemove(dest.id)}
                  onFormat={() => setDestinations(prev => prev.map(d => d.id === dest.id ? { ...d, format: NEXT_FORMAT[d.format] } : d))}
                  onAddKey={() => { setNewDest({ platform: dest.platform, label: dest.label, rtmpUrl: dest.rtmpUrl, streamKey: '' }); setShowAddForm(true); handleRemove(dest.id); }} />
              ))}
            </ul>
          )}
          {showAddForm ? (
            <AddDestination value={newDest} onChange={setNewDest} onAdd={handleAdd} onCancel={() => setShowAddForm(false)} />
          ) : !isStreaming && (
            <button type="button" onClick={() => { setNewDest({ platform: 'youtube', label: '', rtmpUrl: PLATFORMS.youtube.rtmpUrl, streamKey: '' }); setShowAddForm(true); }}
              className="flex w-full items-center justify-center gap-2 rounded-full border-[1.5px] border-dashed border-black/40 py-2.5 text-[14px] font-medium hover:border-black hover:bg-[#F6F7F8]">
              <Plus className="h-4 w-4" /> Add a destination
            </button>
          )}
        </section>
      </div>

      <div className="mt-5 space-y-3">
        {!isStreaming && <TestStream roomName={effectiveRoom} disabled={false} />}
        {isStreaming ? (
          <button type="button" onClick={handleStopLive} className="w-full rounded-full border-2 border-black bg-[#FF3B1F] py-3 text-[15px] font-semibold text-white shadow-[0_4px_0_0_#000] transition-[transform,box-shadow] active:translate-y-[3px] active:shadow-[0_1px_0_0_#000]">
            End stream
          </button>
        ) : (
          <button type="button" onClick={handleGoLive} disabled={enabledCount === 0} className="w-full rounded-full border-2 border-black bg-[#C7F000] py-3 text-[15px] font-semibold text-black shadow-[0_4px_0_0_#000] transition-[transform,box-shadow] active:translate-y-[3px] active:shadow-[0_1px_0_0_#000] disabled:opacity-40 disabled:shadow-none">
            {enabledCount === 0 ? 'Go live' : `Go live · ${enabledCount} ${enabledCount === 1 ? 'destination' : 'destinations'}`}
          </button>
        )}
      </div>
    </Modal>
  );
}

function Switch({ on, onClick, disabled, label }: { on: boolean; onClick: () => void; disabled?: boolean; label: string }) {
  return (
    <button type="button" role="switch" aria-checked={on} aria-label={label} onClick={onClick} disabled={disabled}
      className={`relative h-6 w-10 shrink-0 rounded-full border-[1.5px] border-black transition-colors disabled:opacity-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-black ${on ? 'bg-[#C7F000]' : 'bg-white'}`}>
      <span className={`absolute top-[3px] h-[15px] w-[15px] rounded-full bg-black transition-[left] ${on ? 'left-[19px]' : 'left-[3px]'}`} />
    </button>
  );
}

/** A row's one status line; a signed-in destination's error links to the fix (YouTube's help page, or Settings to reconnect). */
function rowStatus(dest: Destination, needsKey: boolean): React.ReactNode {
  if (dest.status === 'connecting') return <span className="inline-flex items-center gap-1"><Loader2 className="h-3 w-3 animate-spin" /> {dest.signedIn && !dest.streamKey ? 'Setting up on the platform' : 'Connecting'}</span>;
  if (dest.status === 'live') {
    return <span><span className="font-semibold text-[#C42A14]">Live</span>{dest.watchUrl && <> · <a href={dest.watchUrl} target="_blank" rel="noreferrer" className="underline">Watch</a></>}{dest.note && <span className="block whitespace-normal">{dest.note}</span>}</span>;
  }
  if (dest.status === 'error') {
    const help = dest.help ? <> <a href={dest.help} target="_blank" rel="noreferrer" className="font-medium text-black underline">{dest.help.startsWith('/') ? 'Reconnect' : 'How to turn it on'}</a></> : null;
    return <span className="whitespace-normal text-[#C42A14]">{dest.error || 'Could not connect'}{help}</span>;
  }
  if (dest.signedIn) {
    const acc = dest.signedIn.account;
    if (!acc) return 'This account was disconnected. Pick another in Setups.';
    if (acc.status === 'reconnect' || !acc.canLive) return <span>Needs reconnecting <a href="/dashboard/settings?s=connected" target="_blank" rel="noreferrer" className="font-medium text-black underline">Reconnect</a></span>;
    return dest.enabled ? `Signed in as ${acc.name}` : 'Off';
  }
  return needsKey ? 'Needs a stream key' : dest.enabled ? 'Ready' : 'Off';
}

function DestinationRow({ dest, isStreaming, onToggle, onRemove, onFormat, onAddKey }: { dest: Destination; isStreaming: boolean; onToggle: () => void; onRemove: () => void; onFormat: () => void; onAddKey: () => void }) {
  const Icon = PLATFORMS[dest.platform].icon;
  const needsKey = !dest.fromServer && !dest.signedIn && !dest.streamKey.trim() && dest.platform !== 'custom';
  const status = rowStatus(dest, needsKey);
  return (
    <li className="flex items-center gap-3 px-3 py-2.5">
      <Icon className="h-5 w-5 shrink-0 text-black" />
      <div className="min-w-0 flex-1">
        <p className="flex items-center gap-2 text-[14px] font-medium">
          <span className="truncate">{dest.label}</span>
          <button type="button" disabled={isStreaming} onClick={onFormat} title="Which picture this destination gets. Click to change."
            className="rounded-full border border-black/25 px-1.5 text-[11px] font-semibold text-[#4A4E55] hover:border-black hover:text-black disabled:opacity-60">{FORMAT_LABEL[dest.format]}</button>
        </p>
        <p className={`${dest.status === 'error' || dest.note ? '' : 'truncate'} text-[12px] text-[#4A4E55]`}>{status}</p>
      </div>
      {needsKey
        ? <button type="button" onClick={onAddKey} disabled={isStreaming} className="rounded-full border-[1.5px] border-black px-3 py-1 text-[13px] font-medium hover:bg-[#F6F7F8] disabled:opacity-40">Add key</button>
        : <Switch on={dest.enabled} onClick={onToggle} disabled={dest.status === 'connecting' || dest.fromServer} label={`Stream to ${dest.label}`} />}
      {!isStreaming && <button type="button" onClick={onRemove} aria-label={`Remove ${dest.label}`} className="grid h-8 w-8 place-items-center rounded-full text-[#4A4E55] hover:bg-[#F6F7F8] hover:text-black"><Trash2 className="h-4 w-4" /></button>}
    </li>
  );
}

type NewDest = { platform: Platform; label: string; rtmpUrl: string; streamKey: string };
const FIELD = 'w-full rounded-[12px] border-[1.5px] border-black/25 bg-white px-3 py-2 text-[14px] text-black outline-none placeholder:text-[#4A4E55] focus:border-black';

function AddDestination({ value, onChange, onAdd, onCancel }: { value: NewDest; onChange: (v: NewDest) => void; onAdd: () => void; onCancel: () => void }) {
  const preset = PLATFORMS[value.platform];
  const custom = value.platform === 'custom' || value.platform === 'tiktok';
  return (
    <div className="space-y-3 rounded-[16px] border-[1.5px] border-black p-3">
      <label className="block text-[13px] font-semibold">Platform
        <select value={value.platform} onChange={(e) => { const p = e.target.value as Platform; onChange({ ...value, platform: p, rtmpUrl: PLATFORMS[p].rtmpUrl }); }} className={`${FIELD} mt-1`}>
          {(Object.keys(PLATFORMS) as Platform[]).map((p) => <option key={p} value={p}>{PLATFORMS[p].label}</option>)}
        </select>
      </label>
      {custom && <input type="text" placeholder="Server URL (rtmp://…)" value={value.rtmpUrl} onChange={(e) => onChange({ ...value, rtmpUrl: e.target.value })} className={FIELD} />}
      <input type="password" placeholder="Stream key" value={value.streamKey} onChange={(e) => onChange({ ...value, streamKey: e.target.value })} className={FIELD} />
      <p className="text-[12px] text-[#4A4E55]">{preset.keyHelp} Added here, it is used for this show only; add it to a setup to keep it. <HowToConnect guide={streamGuideId(value.platform)} className="!text-[12px]" /></p>
      <div className="flex justify-end gap-2">
        <button type="button" onClick={onCancel} className="rounded-full px-3 py-1.5 text-[13px] font-medium hover:bg-[#F6F7F8]">Cancel</button>
        <button type="button" onClick={onAdd} disabled={!value.streamKey.trim() && value.platform !== 'custom'} className="rounded-full border-[1.5px] border-black bg-[#C7F000] px-4 py-1.5 text-[13px] font-semibold disabled:opacity-40">Add</button>
      </div>
    </div>
  );
}
