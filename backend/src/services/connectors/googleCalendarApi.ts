import { createHash } from 'crypto';
import type { ToolCreds } from './config';
import { postForm, standardGrant, tokenFailure, type AuthUrlInput, type ExchangeInput } from './oauth';
import { callApi, ok, refused } from './restCall';
import { asRecord, asString, ConnectorError, type Grant, type Http, type ToolProfile } from './types';

/**
 * Google Calendar: code + PKCE S256 with state, asked only when the person
 * connects Calendar (incremental consent: include_granted_scopes, so a
 * Google account already used with Cue keeps what it granted). Scopes:
 * openid email (who it is) and calendar.events, the narrowest scope that can
 * add an event; it cannot list calendars, so events go to the primary
 * calendar. calendar.events is a sensitive scope: until Google verifies the
 * app, only its test users can connect (docs/OWNER_ACTIONS.md). Google may let
 * the person untick Calendar on the consent page: Cue then refuses the connect
 * in plain words instead of failing later. Revoke: POST oauth2 /revoke.
 *
 * Idempotent create: Cue picks the event id (`cue` + 32 hex, valid base32hex),
 * fixed per action row; a retry gets 409 "duplicate" and reads that event.
 * Events are tentative and inserted with sendUpdates=none: nobody gets an
 * invite until the host sends it from Google Calendar.
 *
 * OWNER-CONFIRM (not run against Google yet): 409 for a reused event id,
 * including one the person deleted (it reads back as cancelled).
 */

export const GOOGLE_AUTH_URL = 'https://accounts.google.com/o/oauth2/v2/auth';
export const GOOGLE_TOKEN_URL = 'https://oauth2.googleapis.com/token';
export const GOOGLE_REVOKE_URL = 'https://oauth2.googleapis.com/revoke';
export const GOOGLE_USERINFO_URL = 'https://openidconnect.googleapis.com/v1/userinfo';
export const CALENDAR_API = 'https://www.googleapis.com/calendar/v3';
export const EVENTS_SCOPE = 'https://www.googleapis.com/auth/calendar.events';
export const CALENDAR_SCOPES = ['openid', 'email', EVENTS_SCOPE];

export function calendarAuthUrl(x: AuthUrlInput): string {
  const q = new URLSearchParams({
    client_id: x.creds.clientId, redirect_uri: x.redirectUri, response_type: 'code', scope: CALENDAR_SCOPES.join(' '), state: x.state,
    access_type: 'offline', prompt: 'consent', include_granted_scopes: 'true', code_challenge: x.challenge ?? '', code_challenge_method: 'S256',
  });
  return `${GOOGLE_AUTH_URL}?${q.toString()}`;
}

export async function calendarExchange(http: Http, x: ExchangeInput): Promise<Grant> {
  const r = await postForm(http, GOOGLE_TOKEN_URL, {
    code: x.code, client_id: x.creds.clientId, client_secret: x.creds.clientSecret, redirect_uri: x.redirectUri, grant_type: 'authorization_code', code_verifier: x.verifier ?? '',
  });
  if (r.status !== 200 || r.body.error) throw tokenFailure(r.status, r.body);
  const g = standardGrant(r.body, x.now ?? Date.now(), CALENDAR_SCOPES, 'Google Calendar');
  if (!g.scopes.includes(EVENTS_SCOPE)) throw new ConnectorError('fatal', 'Google Calendar was connected without permission to add events. Connect again and tick the calendar box.');
  return g;
}

export async function calendarRefresh(http: Http, creds: ToolCreds, refreshToken: string, now = Date.now()): Promise<Grant> {
  const r = await postForm(http, GOOGLE_TOKEN_URL, { refresh_token: refreshToken, client_id: creds.clientId, client_secret: creds.clientSecret, grant_type: 'refresh_token' });
  if (r.status !== 200 || r.body.error) throw tokenFailure(r.status, r.body);
  const g = standardGrant(r.body, now, CALENDAR_SCOPES, 'Google Calendar');
  return { ...g, refreshToken: g.refreshToken ?? refreshToken };
}

export async function calendarRevoke(http: Http, token: string): Promise<boolean> {
  try {
    return (await postForm(http, GOOGLE_REVOKE_URL, { token })).status === 200;
  } catch {
    return false;
  }
}

export async function calendarProfile(http: Http, g: Grant): Promise<ToolProfile> {
  const r = await callApi(http, 'Google', GOOGLE_USERINFO_URL, { token: g.accessToken });
  const sub = asString(r.body.sub);
  if (!ok(r.status) || !sub) throw new ConnectorError('fatal', 'Google did not say who you are. Try connecting again.');
  return { externalId: sub, accountName: asString(r.body.email) || asString(r.body.name) || 'Google', target: { id: 'primary', name: 'Primary calendar' } };
}

/** The event id Cue uses for one action: the same every time, Google's base32hex alphabet (a-v, 0-9). */
export function eventIdFor(actionId: string): string {
  return `cue${createHash('sha256').update(`cue-agent-action:${actionId}`).digest('hex').slice(0, 32)}`;
}

export interface EventInput { id: string; title: string; description: string; start: Date; minutes: number; timeZone: string; attendees: string[] }
export interface CalendarEvent { id: string; url: string }

const eventOf = (b: Record<string, unknown>): CalendarEvent | null => (asString(b.id) ? { id: asString(b.id), url: asString(b.htmlLink) } : null);

export function eventBody(x: EventInput): Record<string, unknown> {
  const end = new Date(x.start.getTime() + x.minutes * 60_000);
  return {
    id: x.id, summary: x.title.slice(0, 250), description: x.description, status: 'tentative',
    start: { dateTime: x.start.toISOString(), timeZone: x.timeZone }, end: { dateTime: end.toISOString(), timeZone: x.timeZone },
    attendees: x.attendees.slice(0, 100).map((email) => ({ email })), reminders: { useDefault: true },
  };
}

export async function getEvent(http: Http, token: string, id: string): Promise<CalendarEvent | null> {
  const r = await callApi(http, 'Google Calendar', `${CALENDAR_API}/calendars/primary/events/${encodeURIComponent(id)}`, { token });
  if (r.status === 404 || r.status === 410) return null;
  if (!ok(r.status)) throw refused('Google Calendar', r.status, asString(asRecord(r.body.error).message));
  return eventOf(r.body);
}

/** Inserts the tentative event with Cue's id; "already exists" returns that event. */
export async function insertEvent(http: Http, token: string, x: EventInput): Promise<CalendarEvent> {
  const r = await callApi(http, 'Google Calendar', `${CALENDAR_API}/calendars/primary/events?sendUpdates=none`, { token, method: 'POST', body: eventBody(x) });
  const made = ok(r.status) ? eventOf(r.body) : null;
  if (made) return made;
  if (r.status === 409) {
    const there = await getEvent(http, token, x.id);
    if (there) return there;
  }
  const errs = asRecord(r.body.error).errors;
  const reason = asString(asRecord(Array.isArray(errs) ? errs[0] : undefined).reason);
  if (r.status === 403 && /rateLimit|quotaExceeded/i.test(reason)) throw new ConnectorError('transient', 'Google Calendar is busy. Try again in a moment.', 403);
  if (r.status === 403) throw new ConnectorError('reconnect', 'Google Calendar did not allow Cue to add the event. Reconnect it in Settings > Connected tools.', 403);
  throw refused('Google Calendar', r.status, asString(asRecord(r.body.error).message));
}
