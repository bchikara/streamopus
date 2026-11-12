'use client';

import { useState, useCallback, useRef, useEffect } from 'react';
import {
  X, Trash2, Radio, Wifi, WifiOff, Loader2, AlertCircle,
} from 'lucide-react';
import { Sheet } from '@/components/cue/Sheet';
import { logger } from '@/lib/logger';
import { STREAM_STOPPED_EVENT } from '@/hooks/useLiveStatus';
import { SetupPicker, type SetupDestinationFull } from './SetupPicker';

// ─── Platform config ──────────────────────────────────────────────────────────

type Platform = 'youtube' | 'twitch' | 'facebook' | 'instagram' | 'tiktok' | 'custom';

const PLATFORMS: Record<Platform, { label: string; rtmpUrl: string; color: string; icon: React.FC<{ className?: string }> }> = {
  youtube: {
    label: 'YouTube Live',
    rtmpUrl: 'rtmp://a.rtmp.youtube.com/live2',
    color: '#FF0000',
    icon: ({ className }) => (
      <svg className={className} viewBox="0 0 24 24" fill="currentColor">
        <path d="M23.498 6.186a3.016 3.016 0 0 0-2.122-2.136C19.505 3.545 12 3.545 12 3.545s-7.505 0-9.377.505A3.017 3.017 0 0 0 .502 6.186C0 8.07 0 12 0 12s0 3.93.502 5.814a3.016 3.016 0 0 0 2.122 2.136c1.871.505 9.376.505 9.376.505s7.505 0 9.377-.505a3.015 3.015 0 0 0 2.122-2.136C24 15.93 24 12 24 12s0-3.93-.502-5.814zM9.545 15.568V8.432L15.818 12l-6.273 3.568z"/>
      </svg>
    ),
  },
  twitch: {
    label: 'Twitch',
    rtmpUrl: 'rtmp://live.twitch.tv/app',
    color: '#9146FF',
    icon: ({ className }) => (
      <svg className={className} viewBox="0 0 24 24" fill="currentColor">
        <path d="M11.571 4.714h1.715v5.143H11.57zm4.715 0H18v5.143h-1.714zM6 0L1.714 4.286v15.428h5.143V24l4.286-4.286h3.428L22.286 12V0zm14.571 11.143l-3.428 3.428h-3.429l-3 3v-3H6.857V1.714h13.714z"/>
      </svg>
    ),
  },
  facebook: {
    label: 'Facebook Live',
    rtmpUrl: 'rtmps://live-api-s.facebook.com:443/rtmp',
    color: '#1877F2',
    icon: ({ className }) => (
      <svg className={className} viewBox="0 0 24 24" fill="currentColor">
        <path d="M24 12.073c0-6.627-5.373-12-12-12s-12 5.373-12 12c0 5.99 4.388 10.954 10.125 11.854v-8.385H7.078v-3.47h3.047V9.43c0-3.007 1.792-4.669 4.533-4.669 1.312 0 2.686.235 2.686.235v2.953H15.83c-1.491 0-1.956.925-1.956 1.874v2.25h3.328l-.532 3.47h-2.796v8.385C19.612 23.027 24 18.062 24 12.073z"/>
      </svg>
    ),
  },
  instagram: {
    label: 'Instagram Live',
    rtmpUrl: 'rtmps://live-upload.instagram.com:443/rtmp',
    color: '#E1306C',
    icon: ({ className }) => (
      <svg className={className} viewBox="0 0 24 24" fill="currentColor">
        <path d="M12 2.163c3.204 0 3.584.012 4.85.07 3.252.148 4.771 1.691 4.919 4.919.058 1.265.069 1.645.069 4.849 0 3.205-.012 3.584-.069 4.849-.149 3.225-1.664 4.771-4.919 4.919-1.266.058-1.644.07-4.85.07-3.204 0-3.584-.012-4.849-.07-3.26-.149-4.771-1.699-4.919-4.92-.058-1.265-.07-1.644-.07-4.849 0-3.204.013-3.583.07-4.849.149-3.227 1.664-4.771 4.919-4.919 1.266-.057 1.645-.069 4.849-.069zM12 0C8.741 0 8.333.014 7.053.072 2.695.272.273 2.69.073 7.052.014 8.333 0 8.741 0 12c0 3.259.014 3.668.072 4.948.2 4.358 2.618 6.78 6.98 6.98C8.333 23.986 8.741 24 12 24c3.259 0 3.668-.014 4.948-.072 4.354-.2 6.782-2.618 6.979-6.98.059-1.28.073-1.689.073-4.948 0-3.259-.014-3.667-.072-4.947-.196-4.354-2.617-6.78-6.979-6.98C15.668.014 15.259 0 12 0zm0 5.838a6.162 6.162 0 1 0 0 12.324 6.162 6.162 0 0 0 0-12.324zM12 16a4 4 0 1 1 0-8 4 4 0 0 1 0 8zm6.406-11.845a1.44 1.44 0 1 0 0 2.881 1.44 1.44 0 0 0 0-2.881z"/>
      </svg>
    ),
  },
  tiktok: {
    label: 'TikTok Live',
    rtmpUrl: 'rtmp://push.tiktokv.com/stream',
    color: '#010101',
    icon: ({ className }) => (
      <svg className={className} viewBox="0 0 24 24" fill="currentColor">
        <path d="M12.525.02c1.31-.02 2.61-.01 3.91-.02.08 1.53.63 3.09 1.75 4.17 1.12 1.11 2.7 1.62 4.24 1.79v4.03c-1.44-.05-2.89-.35-4.2-.97-.57-.26-1.1-.59-1.62-.93-.01 2.92.01 5.84-.02 8.75-.08 1.4-.54 2.79-1.35 3.94-1.31 1.92-3.58 3.17-5.91 3.21-1.43.08-2.86-.31-4.08-1.03-2.02-1.19-3.44-3.37-3.65-5.71-.02-.5-.03-1-.01-1.49.18-1.9 1.12-3.72 2.58-4.96 1.66-1.44 3.98-2.13 6.15-1.72.02 1.48-.04 2.96-.04 4.44-.99-.32-2.15-.23-3.02.37-.63.41-1.11 1.04-1.36 1.75-.21.51-.15 1.07-.14 1.61.24 1.64 1.82 3.02 3.5 2.87 1.12-.01 2.19-.66 2.77-1.61.19-.33.4-.67.41-1.06.1-1.79.06-3.57.07-5.36.01-4.03-.01-8.05.02-12.07z"/>
      </svg>
    ),
  },
  custom: {
    label: 'Custom RTMP',
    rtmpUrl: '',
    color: '#6B7280',
    icon: ({ className }) => <Radio className={className} />,
  },
};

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
}

interface LiveStreamPanelProps {
  isOpen: boolean;
  onClose: () => void;
  sessionId?: string;
  roomName?: string;
}

// ─── Helpers ──────────────────────────────────────────────────────────────────

function apiBase(): string {
  if (typeof window === 'undefined') return 'http://localhost:8000';
  return `${window.location.protocol}//${window.location.hostname}:8000`;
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

export default function LiveStreamPanel({ isOpen, onClose, sessionId, roomName }: LiveStreamPanelProps) {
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
  const applySetup = (name: string, list: SetupDestinationFull[]) => {
    setDestinations(list.map((d, i) => {
      const platform: Platform = d.platform in PLATFORMS ? (d.platform as Platform) : 'custom';
      return {
        id: `setup-${i}-${Date.now()}`,
        platform,
        format: d.format ?? defaultFormat(d.platform),
        label: d.label || (platform === 'custom' ? (OTHER_NAMES[d.platform] ?? 'Custom RTMP') : PLATFORMS[platform].label),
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

  // ─── Go Live ───────────────────────────────────────────────────────────────
  const handleGoLive = async () => {
    const enabled = destinations.filter(d => d.enabled);
    if (!enabled.length) {
      setGlobalError('Enable at least one destination before going live.');
      return;
    }
    setGlobalError(null);
    setIsStreaming(true);
    enabled.forEach(d => setDestStatus(d.id, 'connecting'));

    const formats = Array.from(new Set(enabled.map(d => d.format)));
    const results = await Promise.all(formats.map(async (format) => {
      const group = enabled.filter(d => d.format === format);
      try {
        const data = await apiFetch('/api/livekit/egress/start', {
          method: 'POST',
          body: JSON.stringify({ roomName: effectiveRoom, format, destinations: group.map(d => ({ url: d.rtmpUrl, streamKey: d.streamKey })) }),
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
    if (!results.some(Boolean)) setIsStreaming(false);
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
      setDestinations(prev => prev.map(d => ({ ...d, status: 'idle', error: undefined })));
    }
  };

  // ─── Toggle single destination (while live — add/remove from egress) ───────
  const handleToggle = async (id: string) => {
    const dest = destinations.find(d => d.id === id);
    if (!dest) return;

    // Can't enable a destination that has no stream key (e.g. a seeded row).
    if (!dest.enabled && !dest.streamKey.trim() && dest.platform !== 'custom') {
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
          body: JSON.stringify({ roomName: effectiveRoom, format: dest.format, destinations: [{ url: dest.rtmpUrl, streamKey: dest.streamKey }] }),
        });
        egressIdRef.current[dest.format] = data.egressId;
        setDestinations(prev => prev.map(d => d.id === id ? { ...d, enabled: true, status: 'live' } : d));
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

  // A modal Sheet, unlike the asset libraries: you come here to enter stream
  // keys and commit to going live, not to reference something while running the
  // room — so it dims and traps focus until you're done.

  const liveCount = destinations.filter(d => d.status === 'live').length;
  const enabledCount = destinations.filter(d => d.enabled).length;

  return (
    <Sheet
      open={isOpen}
      onClose={onClose}
      side="right"
      width="w-full max-w-md"
      modal
      header={
        <div className="flex flex-shrink-0 items-center justify-between border-b border-cue-hair px-6 py-4">
          <div className="flex items-center gap-3">
            <div className={`h-2.5 w-2.5 rounded-full ${isStreaming ? 'animate-pulse bg-cue-danger' : 'bg-cue-faint'}`} />
            <h2 id="cue-sheet-title" className="font-display text-base font-medium tracking-tight text-cue-text">
              Live stream
            </h2>
            {isStreaming && (
              <span className="rounded-full border border-cue-danger/40 bg-cue-danger/15 px-2 py-0.5 text-xs font-semibold text-cue-danger">
                LIVE · {liveCount} dest
              </span>
            )}
          </div>
          <button
            onClick={onClose}
            aria-label="Close live stream settings"
            className="rounded-cue p-1.5 text-cue-muted transition-colors hover:bg-cue-soft hover:text-cue-text focus:outline-none focus-visible:ring-2 focus-visible:ring-cue-lime/40"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      }
    >
        <div className="space-y-5 px-6 py-5">

          {/* Global error */}
          {globalError && (
            <div className="flex items-start gap-3 p-3 bg-cue-danger/10 border border-cue-danger/30 rounded-cue text-cue-danger text-sm">
              <AlertCircle className="w-4 h-4 mt-0.5 flex-shrink-0" />
              <span>{globalError}</span>
            </div>
          )}

          <SetupPicker disabled={isStreaming} onApply={applySetup} />

          {/* Platform quick-add buttons */}
          {!showAddForm && (
            <div>
              <p className="text-xs text-cue-faint uppercase tracking-wider font-semibold mb-3">Add destination</p>
              <div className="grid grid-cols-3 gap-2">
                {(Object.entries(PLATFORMS) as [Platform, typeof PLATFORMS[Platform]][]).map(([key, p]) => {
                  const Icon = p.icon;
                  return (
                    <button
                      key={key}
                      onClick={() => {
                        setNewDest({ platform: key, label: p.label, rtmpUrl: p.rtmpUrl, streamKey: '' });
                        setShowAddForm(true);
                      }}
                      disabled={isStreaming}
                      className="flex flex-col items-center gap-2 p-3 rounded-xl bg-cue-soft hover:bg-cue-hover border border-cue-hair transition-all disabled:opacity-40 disabled:cursor-not-allowed"
                    >
                      <Icon className="w-6 h-6 text-cue-text" />
                      <span className="text-cue-text text-xs font-medium truncate w-full text-center">{p.label}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {/* Add form */}
          {showAddForm && (
            <div className="bg-cue-soft border border-cue-hair rounded-xl p-4 space-y-3">
              <div className="flex items-center justify-between">
                <span className="text-cue-text font-semibold text-sm">{PLATFORMS[newDest.platform].label}</span>
                <button onClick={() => setShowAddForm(false)} className="text-cue-muted hover:text-cue-text p-1">
                  <X className="w-4 h-4" />
                </button>
              </div>

              {/* Custom label */}
              <input
                type="text"
                placeholder={`Name (e.g. ${PLATFORMS[newDest.platform].label})`}
                value={newDest.label}
                onChange={e => setNewDest(p => ({ ...p, label: e.target.value }))}
                className="w-full bg-black/30 border border-cue-hair rounded-cue px-3 py-2 text-cue-text text-sm placeholder:text-cue-faint outline-none focus:border-cue-lime/50"
              />

              {/* Custom RTMP URL (only shown for custom) */}
              {newDest.platform === 'custom' && (
                <input
                  type="text"
                  placeholder="RTMP URL (e.g. rtmp://a.rtmp.youtube.com/live2)"
                  value={newDest.rtmpUrl}
                  onChange={e => setNewDest(p => ({ ...p, rtmpUrl: e.target.value }))}
                  className="w-full bg-black/30 border border-cue-hair rounded-cue px-3 py-2 text-cue-text text-sm placeholder:text-cue-faint outline-none focus:border-cue-lime/50 font-mono"
                />
              )}

              {/* Stream key */}
              <div>
                <input
                  type="password"
                  placeholder="Stream key"
                  value={newDest.streamKey}
                  onChange={e => setNewDest(p => ({ ...p, streamKey: e.target.value }))}
                  className="w-full bg-black/30 border border-cue-hair rounded-cue px-3 py-2 text-cue-text text-sm placeholder:text-cue-faint outline-none focus:border-cue-lime/50 font-mono"
                />
                <p className="text-cue-faint text-xs mt-1">
                  {newDest.platform === 'youtube' && 'Get your stream key from YouTube Studio → Go Live → Stream'}
                  {newDest.platform === 'twitch' && 'Get your stream key from Twitch → Dashboard → Settings → Stream'}
                  {newDest.platform === 'facebook' && 'Get your stream key from Facebook → Live Producer'}
                  {newDest.platform === 'instagram' && 'Get your stream key from Instagram → Go Live → stream key'}
                  {newDest.platform === 'tiktok' && 'Get your stream key from TikTok LIVE Studio'}
                  {newDest.platform === 'custom' && 'Full RTMP URL and stream key from your platform'}
                </p>
              </div>

              <button
                onClick={handleAdd}
                disabled={!newDest.streamKey.trim() && newDest.platform !== 'custom'}
                className="w-full py-2 bg-cue-lime hover:brightness-105 disabled:opacity-40 disabled:cursor-not-allowed text-black font-semibold rounded-lg transition-colors text-sm"
              >
                Add destination
              </button>
            </div>
          )}

          {/* Destination list */}
          {destinations.length > 0 && (
            <div className="space-y-2">
              <p className="text-xs text-cue-faint uppercase tracking-wider font-semibold">Destinations</p>
              {destinations.map(dest => {
                const platform = PLATFORMS[dest.platform];
                const Icon = platform.icon;
                return (
                  <div
                    key={dest.id}
                    className={`flex items-center gap-3 p-3.5 rounded-xl border transition-all ${
                      dest.status === 'live'
                        ? 'bg-cue-danger/10 border-cue-danger/30'
                        : dest.status === 'error'
                        ? 'bg-red-900/20 border-red-700/30'
                        : 'bg-cue-soft border-cue-hair'
                    }`}
                  >
                    {/* Platform icon */}
                    <div className="w-9 h-9 rounded-full flex items-center justify-center flex-shrink-0" style={{ backgroundColor: platform.color + '33', border: `1px solid ${platform.color}55` }}>
                      <Icon className="w-5 h-5 text-cue-text" />
                    </div>

                    {/* Info */}
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center gap-2">
                        <span className="text-cue-text text-sm font-medium truncate">{dest.label}</span>
                        <button
                          type="button"
                          disabled={isStreaming}
                          onClick={() => setDestinations(prev => prev.map(d => d.id === dest.id ? { ...d, format: NEXT_FORMAT[d.format] } : d))}
                          title={`This destination gets the ${FORMAT_LABEL[dest.format]} stream. Click to switch to ${FORMAT_LABEL[NEXT_FORMAT[dest.format]]}.`}
                          aria-label={`${dest.label} canvas: ${FORMAT_LABEL[dest.format]}`}
                          className="rounded-full border border-cue-hair-strong px-1.5 py-px text-[10px] font-semibold text-cue-muted hover:text-cue-text disabled:opacity-60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cue-lime/50"
                        >
                          {FORMAT_LABEL[dest.format]}
                        </button>
                      </div>
                      <div className="flex items-center gap-1.5 mt-0.5">
                        {dest.status === 'idle' && !dest.streamKey.trim() && dest.platform !== 'custom' && (
                          <span className="text-yellow-500/80 text-xs">Needs stream key</span>
                        )}
                        {dest.status === 'idle' && (dest.streamKey.trim() || dest.platform === 'custom') && <span className="text-cue-faint text-xs">Ready</span>}
                        {dest.status === 'connecting' && (
                          <span className="text-cue-warn text-xs flex items-center gap-1"><Loader2 className="w-3 h-3 animate-spin" />Connecting…</span>
                        )}
                        {dest.status === 'live' && (
                          <span className="text-cue-danger text-xs flex items-center gap-1"><span className="w-1.5 h-1.5 rounded-full bg-cue-danger animate-pulse inline-block" />LIVE</span>
                        )}
                        {dest.status === 'error' && (
                          <span className="text-cue-danger text-xs truncate">{dest.error || 'Error'}</span>
                        )}
                      </div>
                    </div>

                    {/* Keyless (seeded) row: prompt for a key instead of a toggle */}
                    {!dest.streamKey.trim() && dest.platform !== 'custom' ? (
                      <button
                        onClick={() => {
                          setNewDest({ platform: dest.platform, label: dest.label, rtmpUrl: dest.rtmpUrl, streamKey: '' });
                          setShowAddForm(true);
                          handleRemove(dest.id);
                        }}
                        disabled={isStreaming}
                        className="flex-shrink-0 rounded-lg border border-cue-lime/40 bg-cue-lime/10 px-3 py-1.5 text-xs font-medium text-cue-lime transition-colors hover:bg-cue-lime/20 disabled:opacity-40"
                      >
                        Add key
                      </button>
                    ) : (
                      <button
                        onClick={() => handleToggle(dest.id)}
                        disabled={dest.status === 'connecting'}
                        className={`relative w-11 h-6 rounded-full transition-colors flex-shrink-0 disabled:opacity-50 ${
                          dest.enabled ? 'bg-cue-lime' : 'bg-cue-press'
                        }`}
                      >
                        <div className={`absolute top-0.5 w-5 h-5 bg-white rounded-full shadow transition-transform ${dest.enabled ? 'right-0.5' : 'left-0.5'}`} />
                      </button>
                    )}

                    {/* Remove */}
                    <button
                      onClick={() => handleRemove(dest.id)}
                      disabled={isStreaming}
                      className="text-cue-faint hover:text-cue-danger transition-colors p-1 disabled:opacity-30 disabled:cursor-not-allowed"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                );
              })}
            </div>
          )}

          {/* Empty state */}
          {destinations.length === 0 && !showAddForm && (
            <div className="text-center py-12">
              <Wifi className="w-10 h-10 text-cue-faint mx-auto mb-3" />
              <p className="text-cue-muted text-sm font-medium">No destinations yet</p>
              <p className="text-cue-faint text-xs mt-1">Pick a platform above to add a stream destination</p>
            </div>
          )}
        </div>

        {/* Footer — Go Live button */}
        {destinations.length > 0 && (
          <div className="px-6 py-4 border-t border-cue-hair flex-shrink-0 space-y-2">
            {isStreaming ? (
              <button
                onClick={handleStopLive}
                className="w-full py-3 bg-cue-danger hover:brightness-110 text-black font-semibold rounded-cue transition-colors flex items-center justify-center gap-2"
              >
                <WifiOff className="w-5 h-5" />
                Stop Streaming
              </button>
            ) : (
              <button
                onClick={handleGoLive}
                disabled={enabledCount === 0}
                className="w-full py-3 bg-cue-lime hover:brightness-105 disabled:opacity-40 disabled:cursor-not-allowed text-black font-bold rounded-xl transition-colors flex items-center justify-center gap-2"
              >
                <Wifi className="w-5 h-5" />
                Go Live {enabledCount > 0 ? `· ${enabledCount} destination${enabledCount > 1 ? 's' : ''}` : ''}
              </button>
            )}
            <p className="text-center text-cue-faint text-xs">
              Powered by LiveKit Egress · Low-latency composite stream
            </p>
          </div>
        )}
    </Sheet>
  );
}
