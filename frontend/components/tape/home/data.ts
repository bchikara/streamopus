'use client';

import { useEffect, useState } from 'react';
import { api } from '@/lib/api';
import { API_BASE_URL } from '@/lib/api-config';
import { useSession } from '@/contexts/SessionContext';
import { getData } from '@/lib/net/loadError';
import { useApiData } from '@/lib/net/useApiData';
import { inFlightNotOnTakes, uploadNeed, uploadsSummary, type TakeSafety, type TakeUpload } from '@/lib/recording/takeUploadView';

/**
 * Everything the call sheet needs, from APIs that exist today: shows with
 * their takes and per-track status (REST /api/projects), sessions (SessionContext) and
 * AI moments waiting for review (REST /api/clips). Derives "today", "recent",
 * "needs you" so the page only renders.
 */

export interface Track { id: string; type: string; status: 'processing' | 'ready' | 'error' }
/** `upload`: where a still-processing take really stands (backend services/takeUploadState.ts); absent once ready. */
export interface Take { id: string; name: string; duration: number; status: 'processing' | 'ready' | 'error'; thumbnail?: boolean | null; poster?: string | null; createdAt: string; tracks: Track[]; showId: string; showName: string; upload?: TakeUpload; safety?: TakeSafety }
export interface Show { id: string; name: string; thumbnail?: string | null; recordingCount: number; lastViewedAt?: string | null; recordings: Omit<Take, 'showId' | 'showName'>[] }
export interface Booking { planned?: boolean; id: string; name: string; at: number; status: string; invitees: number; started?: boolean; showId?: string; shareToken?: string; people: Readiness[] }
/**
 * One person coming to a booking, and only what is known about them: they
 * opened the link (they are on the crew), what their green room saw, and
 * whether they are in the call right now.
 */
export interface Readiness { userId: string; name: string; role: 'producer' | 'guest'; check?: { camera: boolean; mic: boolean }; here: boolean }
/** Consecutive takes from one show on one day, shown as a single line. */
export interface TakeGroup { key: string; showId: string; showName: string; takes: Take[]; at: number }
export interface Need { key: string; tone: 'red' | 'lime' | 'grey'; text: string; action: string; href: string; review?: { takeId: string; title: string } }

/** Fired after a rename or delete so every list of shows reloads. */
export const SHOWS_CHANGED = 'cue:shows-changed';
export const refreshShows = () => window.dispatchEvent(new Event(SHOWS_CHANGED));

/** Your shows with their takes (REST), reloaded when SHOWS_CHANGED fires and when Cue is reachable again. */
function useShows() {
  return useApiData<Show[]>('shows', () => getData('/api/projects', (b) => (Array.isArray(b.shows) ? (b.shows as Show[]) : undefined)), { events: [SHOWS_CHANGED] });
}

/** The take's poster frame by its random public path from the API (backend services/posterUrl.ts). */
export const takeFrame = (poster?: string | null) => (poster ? `${API_BASE_URL}${poster}` : null);

/** A session is stored as a calendar date plus a local "HH:MM" start; combine them in the viewer's time zone. */
function startOf(date: string, time?: string): number {
  const ymd = String(date).slice(0, 10);
  const t = /^\d{1,2}:\d{2}$/.test(time ?? '') ? time : '00:00';
  const at = new Date(`${ymd}T${t!.padStart(5, '0')}`).getTime();
  return Number.isNaN(at) ? Number.NaN : at;
}

interface ClipRow { _id: string; recordingId: string }
/** A take still uploading, per person (from /api/upload/in-flight). */
export interface InFlight { takeKey: string; sessionId: string | null; projectId: string; showName: string; person: string; bytesDone: number; bytesTotal: number; state: 'uploading' | 'stalled' | 'failed'; lastActivity: string }

/** Someone in one of your sessions right now, as the call server (LiveKit) sees it. */
export interface Present { sessionId: string; sessionName: string; userId: string; name: string; camera: boolean; mic: boolean; since: string | null }

/** Who is in your studio: refreshed every 15 seconds while the page is visible. */
function usePresence() {
  const [people, setPeople] = useState<Present[]>([]);
  useEffect(() => {
    let alive = true;
    const load = async () => {
      if (document.visibilityState !== 'visible') return;
      const r = await api.get('/api/sessions/presence');
      const list = (r as { people?: Present[] }).people;
      if (alive && Array.isArray(list)) setPeople(list);
    };
    void load();
    const id = window.setInterval(load, 15000);
    document.addEventListener('visibilitychange', load);
    return () => { alive = false; window.clearInterval(id); document.removeEventListener('visibilitychange', load); };
  }, []);
  return people;
}

/** Polls only while something is uploading; one fetch otherwise. */
function useInFlight() {
  const [rows, setRows] = useState<InFlight[]>([]);
  useEffect(() => {
    let alive = true;
    let timer = 0;
    const load = async () => {
      const r = await api.get('/api/upload/in-flight');
      const list = (r as { takes?: InFlight[] }).takes;
      if (!alive) return;
      const next = Array.isArray(list) ? list : [];
      setRows(next);
      if (next.some((x) => x.state === 'uploading')) timer = window.setTimeout(load, 10000);
    };
    void load();
    return () => { alive = false; window.clearTimeout(timer); };
  }, []);
  return rows;
}

/**
 * Guests open their link and check their devices in the hours before a
 * booking. While one is coming up within three hours, re-read sessions every
 * 30 seconds (visible tab only) so the readiness lines stay current.
 */
function useReadinessRefresh(upcoming: Booking[], refetch: () => Promise<void>) {
  const soon = upcoming.some((b) => b.at - Date.now() < 3 * 3600000);
  useEffect(() => {
    if (!soon) return;
    const id = window.setInterval(() => { if (document.visibilityState === 'visible') void refetch(); }, 30000);
    return () => window.clearInterval(id);
  }, [soon, refetch]);
}

export function useHome() {
  const showsQ = useShows();
  const loadedShows = showsQ.data;
  const { sessions, refetchSessions } = useSession();
  const inFlightRows = useInFlight();
  const present = usePresence();
  const [clips, setClips] = useState<ClipRow[]>([]);
  useEffect(() => {
    void api.get('/api/clips?status=suggested&limit=200').then((r) => {
      const list = (r as { clips?: ClipRow[] }).clips;
      if (Array.isArray(list)) setClips(list);
    });
  }, []);

  const shows = loadedShows ?? [];
  const takes: Take[] = shows
    .flatMap((s) => (s.recordings ?? []).map((r) => ({ ...r, showId: s.id, showName: s.name })))
    .sort((a, b) => +new Date(b.createdAt) - +new Date(a.createdAt));
  // A take the sheet already shows as paused or unfinished is not said again by the per-person upload row.
  const inFlight = inFlightNotOnTakes(inFlightRows, takes);
  const now = Date.now();
  const hereIn = new Set(present.map((p) => `${p.sessionId}:${p.userId}`));
  const all: Booking[] = sessions.map((s) => ({
    people: (s.crew ?? []).map((c) => ({
      userId: String(c.userId), name: c.name, role: c.role, here: hereIn.has(`${s.id}:${String(c.userId)}`),
      check: c.check ? { camera: c.check.camera, mic: c.check.mic } : undefined,
    })),
    id: s.id, name: s.name, at: startOf(s.date, s.startTime), status: String(s.status),
    invitees: s.invitees?.length ?? 0, showId: s.projectId, shareToken: s.shareToken,
    // A real booking was planned ahead or has guests. "Record now" also makes a
    // session dated right now; those are takes in progress, not bookings.
    planned: (s.invitees?.length ?? 0) > 0 || startOf(s.date, s.startTime) - +new Date(s.createdAt) > 30 * 60000,
  }));
  // In progress = someone is in the call right now (LiveKit), not the stored status, which the studio never updates.
  const occupied = new Set(present.map((p) => p.sessionId));
  const live = all.filter((b) => occupied.has(b.id));
  // Real bookings ahead of now, plus anything that started in the last 15 minutes (so you can still walk in).
  const upcoming = all
    .filter((b) => b.status === 'scheduled' && b.planned && b.at >= now - 15 * 60000)
    .map((b) => ({ ...b, started: b.at < now }))
    .sort((a, b) => a.at - b.at)
    .slice(0, 4);

  useReadinessRefresh(upcoming, refetchSessions);

  const byTake = new Map<string, number>();
  clips.forEach((c) => byTake.set(c.recordingId, (byTake.get(c.recordingId) ?? 0) + 1));
  const needs: Need[] = [];
  takes.forEach((t) => {
    const n = byTake.get(t.id);
    if (n) needs.push({ key: `m-${t.id}`, tone: 'lime', text: `${n} moment${n === 1 ? '' : 's'} to review from ${t.showName}`, action: 'Review', href: `/dashboard/library?show=${t.showId}`, review: { takeId: t.id, title: t.showName } });
    if (t.tracks.some((k) => k.status === 'error')) needs.push({ key: `e-${t.id}`, tone: 'red', text: `A track in ${t.showName} did not finish`, action: 'Check', href: `/dashboard/library?show=${t.showId}` });
    // A paused or unfinished upload is never "safe": it is listed until it finishes, is kept or removed.
    const up = t.upload && uploadNeed(t.upload, t.showName);
    if (up) needs.push({ key: `p-${t.id}`, ...up, href: `/dashboard/library?show=${t.showId}` });
    if (t.safety?.kind === 'missing') needs.push({ key: `e-m-${t.id}`, tone: 'red', text: `An upload in ${t.showName} didn’t finish`, action: 'See', href: `/dashboard/library?show=${t.showId}` });
  });
  // Only a failed upload needs the host. One waiting on someone's computer finishes when they open Cue
  // again (crash journal), and the calm "Saving" line on the timeline already shows it.
  inFlight.filter((f) => f.state === 'failed').forEach((f) => needs.unshift({
    key: `u-${f.takeKey}`, tone: 'red', action: 'See',
    text: `${f.person}'s upload didn’t finish in ${f.showName}`,
    href: `/dashboard/library?show=${f.projectId}`,
  }));
  upcoming.filter((b) => !b.started && b.invitees === 0 && b.people.length === 0 && b.at - now > 30 * 60000 && b.at - now < 7 * 86400000).forEach((b) => needs.push({ key: `g-${b.id}`, tone: 'grey', text: `No guest invited to ${b.name}`, action: 'Invite', href: `/dashboard/schedule?invite=${b.id}` }));

  const groups: TakeGroup[] = [];
  takes.slice(0, 30).forEach((t) => {
    const at = +new Date(t.createdAt);
    const last = groups[groups.length - 1];
    if (last && last.showId === t.showId && new Date(last.at).toDateString() === new Date(at).toDateString()) last.takes.push(t);
    else groups.push({ key: t.id, showId: t.showId, showName: t.showName, takes: [t], at });
  });
  const dayStart = new Date(); dayStart.setHours(0, 0, 0, 0);
  const safeToday = takes.filter((t) => +new Date(t.createdAt) >= +dayStart && t.status === 'ready' && !t.tracks.some((k) => k.status !== 'ready')).length;
  const waiting = clips.length;
  // Counted from Needs you itself, so the subtitle and the list never disagree.
  const uploads = uploadsSummary(needs);

  // The link to hand out when nothing is booked: the newest session that is still open, so repeated
  // "copy guest link" never creates a pile of empty sessions.
  const openLink = all.filter((b) => b.shareToken && (b.status === 'scheduled' || b.status === 'active' || b.status === 'live')).sort((a, b) => b.at - a.at)[0];

  return { present, inFlight, openLink, loading: showsQ.loading, showsQ, shows, takes, groups: groups.slice(0, 6), live, upcoming, needs, momentsByTake: byTake, safeToday, waiting, uploads };
}
