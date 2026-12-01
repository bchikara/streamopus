/**
 * What support chat attaches to a message, built once and shown to the
 * person line by line before they send, so what they see is exactly what goes
 * (components/support). The server keeps only these fields
 * (backend services/support/supportRules.ts sanitizeContext); the labels here
 * match the lines the team reads.
 */

export type SupportPage = 'green-room' | 'studio' | 'other';
export type SupportRole = 'host' | 'producer' | 'guest' | 'other';

/** Results the green room or studio already has (useDeviceCheckReport's inputs). Unknown is null. */
export interface SupportChecks {
  camera?: boolean | null;
  micHeard?: boolean | null;
  headphones?: boolean | null;
  uplinkMbps?: number | null;
  permission?: 'granted' | 'prompt' | 'denied' | 'unknown';
}

/** A scrubbed browser error (lib/support/recentErrors.ts). */
export interface SupportError { message: string; at: string; where?: string }

export interface SupportContext {
  page?: SupportPage;
  sessionId?: string;
  role?: SupportRole;
  browser?: string;
  os?: string;
  device?: string;
  screen?: string;
  language?: string;
  online?: boolean;
  checks?: SupportChecks;
  errors?: SupportError[];
}

export interface BrowserFacts {
  userAgent: string;
  /** navigator.maxTouchPoints: iPads report a Mac user agent. */
  touchPoints?: number;
  screen?: { width: number; height: number };
  language?: string;
  online?: boolean;
}

function version(ua: string, re: RegExp): string {
  const m = ua.match(re);
  return m?.[1] ? ` ${m[1].split('.')[0]}` : '';
}

export function parseUserAgent(ua: string, touchPoints = 0): { browser: string; os: string; device: string } {
  const browser = /Edg\//.test(ua) ? `Edge${version(ua, /Edg\/([\d.]+)/)}`
    : /OPR\//.test(ua) ? `Opera${version(ua, /OPR\/([\d.]+)/)}`
      : /Firefox\/|FxiOS\//.test(ua) ? `Firefox${version(ua, /(?:Firefox|FxiOS)\/([\d.]+)/)}`
        : /Chrome\/|CriOS\//.test(ua) ? `Chrome${version(ua, /(?:Chrome|CriOS)\/([\d.]+)/)}`
          : /Safari\//.test(ua) ? `Safari${version(ua, /Version\/([\d.]+)/)}`
            : 'Unknown browser';
  const iPadAsMac = /Macintosh/.test(ua) && touchPoints > 1;
  const os = /iPhone/.test(ua) ? 'iOS'
    : /iPad/.test(ua) || iPadAsMac ? 'iPadOS'
      : /Android/.test(ua) ? `Android${version(ua, /Android ([\d.]+)/)}`
        : /CrOS/.test(ua) ? 'ChromeOS'
          : /Windows/.test(ua) ? 'Windows'
            : /Mac OS X|Macintosh/.test(ua) ? 'macOS'
              : /Linux/.test(ua) ? 'Linux' : 'Unknown system';
  const device = /iPhone|Mobi/.test(ua) ? 'phone' : /iPad|Tablet|Android/.test(ua) || iPadAsMac ? 'tablet' : 'desktop';
  return { browser, os, device };
}

export function buildSupportContext(input: {
  facts: BrowserFacts;
  page: SupportPage;
  sessionId?: string;
  role?: SupportRole | null;
  checks?: SupportChecks;
  errors?: SupportError[];
}): SupportContext {
  const { facts } = input;
  const ua = parseUserAgent(facts.userAgent, facts.touchPoints);
  const checks = input.checks ? Object.fromEntries(Object.entries(input.checks).filter(([, v]) => v !== undefined)) as SupportChecks : undefined;
  return {
    page: input.page,
    ...(input.sessionId ? { sessionId: input.sessionId } : {}),
    ...(input.role ? { role: input.role } : {}),
    ...ua,
    ...(facts.screen ? { screen: `${facts.screen.width}x${facts.screen.height}` } : {}),
    ...(facts.language ? { language: facts.language } : {}),
    ...(facts.online !== undefined ? { online: facts.online } : {}),
    ...(checks && Object.keys(checks).length ? { checks } : {}),
    ...(input.errors?.length ? { errors: input.errors.slice(-5) } : {}),
  };
}

const PAGE_LABEL: Record<SupportPage, string> = { 'green-room': 'Green room', studio: 'Studio', other: 'Cue' };
const yesNo = (v: boolean | null | undefined): string => (v === true ? 'yes' : v === false ? 'no' : 'not checked');

/** The diagnostics as label/value rows, in the order the team reads them. */
export function diagnosticLines(c: SupportContext): Array<{ label: string; value: string }> {
  const rows: Array<{ label: string; value: string }> = [];
  const add = (label: string, value: string | undefined) => { if (value) rows.push({ label, value }); };
  add('Page', c.page ? PAGE_LABEL[c.page] : undefined);
  add('Role', c.role);
  add('Session', c.sessionId);
  add('Browser', c.browser);
  add('System', c.os);
  add('Device', c.device);
  add('Screen', c.screen);
  add('Language', c.language);
  if (c.online !== undefined) add('Online', c.online ? 'yes' : 'no');
  const k = c.checks;
  if (k) {
    if ('camera' in k) add('Camera working', yesNo(k.camera));
    if ('micHeard' in k) add('Mic heard sound', yesNo(k.micHeard));
    if ('headphones' in k) add('Headphones', yesNo(k.headphones));
    if (typeof k.uplinkMbps === 'number') add('Upload speed', `${Math.round(k.uplinkMbps * 10) / 10} Mbps`);
    add('Camera/mic permission', k.permission);
  }
  (c.errors ?? []).forEach((e, i) => add(`Recent error ${i + 1}`, `${e.message}${e.where ? ` (${e.where})` : ''}, ${e.at.slice(11, 16)} UTC`));
  return rows;
}

/** A guest identity (guest.cue.invalid) or a test address cannot get a reply by email. */
export function isReplyableEmail(email: string | null | undefined): boolean {
  if (!email) return false;
  const e = email.trim().toLowerCase();
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e) && !/\.(invalid|test|localhost|local)$/.test(e);
}
